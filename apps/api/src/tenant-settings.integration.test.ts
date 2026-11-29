import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseHandle } from '@platform/db';
import { PersistentTenantSettingsStore } from './tenant-settings-store.js';

const configured = process.env.DATABASE_URL;
const connectionString = configured ? new URL(configured).toString() : null;
const suite = connectionString && process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;

suite('persistent tenant settings', () => {
  let admin: ReturnType<typeof postgres>;
  let database: DatabaseHandle;
  let store: PersistentTenantSettingsStore;
  let tenantA: string;
  let tenantB: string;
  let user: string;

  beforeAll(async () => {
    if (!connectionString) throw new Error('DATABASE_URL required');
    admin = postgres(connectionString, { max: 1, prepare: false });
    database = createDatabase(connectionString, { role: 'platform_app', maxConnections: 1 });
    store = new PersistentTenantSettingsStore(database);
    tenantA = crypto.randomUUID();
    tenantB = crypto.randomUUID();
    user = crypto.randomUUID();
    await admin`
      insert into users (id, oidc_issuer, oidc_subject, email, display_name)
      values (${user}::uuid, 'settings-test', ${`u-${user}`}, 'settings@test', 'Settings')
    `;
    await admin`
      insert into organizations (id, slug, name)
      values
        (${tenantA}, ${`settings-a-${tenantA.slice(0, 8)}`}, 'Settings A'),
        (${tenantB}, ${`settings-b-${tenantB.slice(0, 8)}`}, 'Settings B')
    `;
  });

  afterAll(async () => {
    if (admin) {
      await admin`delete from tenant_settings where tenant_id in (${tenantA}, ${tenantB})`.catch(
        () => undefined,
      );
      await admin`delete from organizations where id in (${tenantA}, ${tenantB})`.catch(
        () => undefined,
      );
      await admin`delete from users where id = ${user}`.catch(() => undefined);
      await admin.end({ timeout: 5 }).catch(() => undefined);
    }
    await database?.close().catch(() => undefined);
  });

  it('returns defaults and persists an upsert scoped to the tenant', async () => {
    const contextA = { tenantId: tenantA, requestId: 'settings-a', userId: user };
    const initial = await store.get(contextA);
    expect(initial).toMatchObject({
      tenantId: tenantA,
      locale: 'en',
      timezone: 'UTC',
      displayName: null,
      updatedAt: null,
    });

    const saved = await store.put(
      contextA,
      {
        locale: 'es',
        timezone: 'Europe/Madrid',
        displayName: 'Settings A Labs',
        primaryColor: '#2563eb',
        logoUrl: 'https://cdn.example.test/a.svg',
      },
      user,
    );
    expect(saved).toMatchObject({
      locale: 'es',
      timezone: 'Europe/Madrid',
      displayName: 'Settings A Labs',
      updatedBy: user,
    });
    expect(saved.updatedAt).not.toBeNull();

    const reread = await store.get(contextA);
    expect(reread).toMatchObject({
      locale: 'es',
      displayName: 'Settings A Labs',
      primaryColor: '#2563eb',
    });

    const other = await store.get({ tenantId: tenantB, requestId: 'settings-b', userId: user });
    expect(other).toMatchObject({ tenantId: tenantB, locale: 'en', displayName: null });

    const rows = await admin<
      { locale: string; display_name: string | null; updated_by: string | null }[]
    >`select locale, display_name, updated_by from tenant_settings where tenant_id = ${tenantA}::uuid`;
    expect(rows[0]).toMatchObject({
      locale: 'es',
      display_name: 'Settings A Labs',
      updated_by: user,
    });
  });
});
