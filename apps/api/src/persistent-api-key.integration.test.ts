import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseHandle } from '@platform/db';
import { PersistentApiKeyStore, generateApiKey } from './api-key-store.js';

const enabled = process.env.RUN_API_INTEGRATION === '1' && Boolean(process.env.DATABASE_URL);
const suite = enabled ? describe : describe.skip;

suite('persistent API keys with PostgreSQL RLS', () => {
  let admin: ReturnType<typeof postgres>;
  let store: PersistentApiKeyStore;
  let database: DatabaseHandle;
  const userId = randomUUID();
  const tenantA = randomUUID();
  const tenantB = randomUUID();

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is required');
    admin = postgres(connectionString, { max: 1, prepare: false });
    database = createDatabase(connectionString, { role: 'platform_app', maxConnections: 1 });
    store = new PersistentApiKeyStore(database);
    await admin`
      insert into users (id, oidc_issuer, oidc_subject, email, display_name)
      values (${userId}, 'https://integration.test', ${userId}, ${`${userId}@integration.test`}, 'API Key Integration')
    `;
    await admin`
      insert into organizations (id, slug, name, created_by)
      values (${tenantA}, ${`api-key-a-${tenantA}`}, 'API Key A', ${userId}),
             (${tenantB}, ${`api-key-b-${tenantB}`}, 'API Key B', ${userId})
    `;
  });

  afterAll(async () => {
    if (store) await store.close();
    if (admin) {
      await admin`delete from users where id=${userId}`;
      await admin.end({ timeout: 5 });
    }
  });

  it('enforces tenant scope and preserves lifecycle semantics in PostgreSQL', async () => {
    const contextA = { tenantId: tenantA, requestId: 'api-key-integration', userId };
    const contextB = { tenantId: tenantB, requestId: 'api-key-integration', userId };
    const created = await store.create(contextA, {
      name: 'integration-key',
      scopes: ['orders:read'],
      createdBy: userId,
    });

    await expect(store.verify(created.record.prefix, created.raw, tenantA)).resolves.toMatchObject({
      id: created.record.id,
      tenantId: tenantA,
      scopes: ['orders:read'],
    });
    const used = await store.verify(created.record.prefix, created.raw, tenantA);
    expect(used?.lastUsedAt).toBeGreaterThan(0);
    await expect(store.verify(created.record.prefix, created.raw, tenantB)).resolves.toBeNull();

    const rotated = await store.rotate(contextA, created.record.id);
    await expect(store.verify(created.record.prefix, created.raw, tenantA)).resolves.toBeNull();
    await expect(store.verify(rotated.record.prefix, rotated.raw, tenantA)).resolves.toMatchObject({
      id: rotated.record.id,
    });

    const expired = await store.create(contextA, {
      name: 'expired-key',
      scopes: ['orders:read'],
      expiresInMs: -1,
      createdBy: userId,
    });
    await expect(store.verify(expired.record.prefix, expired.raw, tenantA)).resolves.toBeNull();

    await store.revoke(contextA, rotated.record.id);
    await expect(store.verify(rotated.record.prefix, rotated.raw, tenantA)).resolves.toBeNull();
    await expect(store.list(contextB)).resolves.toEqual({ items: [], nextCursor: null });
  });

  it('throttles the last_used_at write without freezing the value (B-12)', async () => {
    const contextA = { tenantId: tenantA, requestId: 'api-key-throttle', userId };
    const created = await store.create(contextA, {
      name: 'throttled-key',
      scopes: ['orders:read'],
      createdBy: userId,
    });

    const first = await store.verify(created.record.prefix, created.raw, tenantA);
    expect(first?.lastUsedAt).toBeGreaterThan(0);
    const afterFirst = await admin`
      select last_used_at, updated_at from api_keys where id = ${created.record.id}
    `;
    expect(afterFirst[0]?.last_used_at).not.toBeNull();

    // A second use inside the window must not touch the hot row again.
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await store.verify(created.record.prefix, created.raw, tenantA);
    expect(second?.lastUsedAt).toBe(first?.lastUsedAt);
    const afterSecond = await admin`
      select last_used_at, updated_at from api_keys where id = ${created.record.id}
    `;
    expect(new Date(afterSecond[0]!.updated_at as string).getTime()).toBe(
      new Date(afterFirst[0]!.updated_at as string).getTime(),
    );

    // Once the stored value ages out the next request refreshes it.
    await admin`
      update api_keys
      set last_used_at = now() - interval '2 hours', updated_at = now() - interval '2 hours'
      where id = ${created.record.id}
    `;
    await new Promise((resolve) => setTimeout(resolve, 10));
    const refreshed = await store.verify(created.record.prefix, created.raw, tenantA);
    expect(refreshed?.lastUsedAt).toBeGreaterThan(first!.lastUsedAt!);
  });

  it('retries a cross-tenant prefix collision instead of failing the request (B-17)', async () => {
    const foreignPrefix = `pk_${randomUUID().replace(/-/g, '').slice(0, 5)}`;
    await admin`
      insert into api_keys (tenant_id, prefix, hash, scopes, name, created_by)
      values (${tenantB}, ${foreignPrefix}, ${'a'.repeat(64)}, '[]'::jsonb, 'foreign-key', ${userId})
    `;

    // The pre-check cannot see tenant B under RLS, so the first insert hits the
    // global unique index. The store must retry the transaction with a fresh
    // prefix rather than surface a 409.
    const colliding = { ...generateApiKey(), prefix: foreignPrefix };
    const fresh = generateApiKey();
    const candidates = [colliding, fresh];
    let calls = 0;
    const retrying = new PersistentApiKeyStore(database, {
      generateKey: () => candidates[calls++] ?? generateApiKey(),
    });

    const created = await retrying.create(
      { tenantId: tenantA, requestId: 'api-key-collision', userId },
      { name: 'collision-key', scopes: ['orders:read'], createdBy: userId },
    );

    expect(calls).toBe(2);
    expect(created.record.prefix).toBe(fresh.prefix);
    await expect(
      retrying.verify(created.record.prefix, created.raw, tenantA),
    ).resolves.toMatchObject({ id: created.record.id });
  });
});
