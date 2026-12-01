import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseHandle } from '@platform/db';
import { buildApp } from './app.js';
import { PersistentInventoryStore } from './inventory-store.js';
import { PersistentPaymentStore } from './payment-store.js';
import { PersistentIdentityStore } from './persistent-identity-store.js';
import { PersistentWebhookStore } from './webhook-store.js';

const configured = process.env.DATABASE_URL;
const connectionUrl = configured ? new URL(configured) : null;
connectionUrl?.searchParams.delete('schema');
const connectionString = connectionUrl?.toString();
const enabled = process.env.RUN_DB_INTEGRATION === '1' && Boolean(connectionString);
const suite = enabled ? describe : describe.skip;
const encryptionKey = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

function sessionCookie(response: { headers: Record<string, unknown> }): string {
  const value = response.headers['set-cookie'];
  const cookieValue = Array.isArray(value) ? value[0] : value;
  if (typeof cookieValue !== 'string') throw new Error('session_cookie_missing');
  return cookieValue.split(';', 1)[0] ?? '';
}

suite('keyset cursor precision', () => {
  let admin: ReturnType<typeof postgres>;
  let database: DatabaseHandle;
  let app: ReturnType<typeof buildApp>;
  let branchId = '';
  let cookie = '';
  const userId = randomUUID();
  const memberUserId = randomUUID();
  const tenantId = randomUUID();
  const slug = `cursor-${tenantId}`;
  const host = `${slug}.app.localhost`;

  beforeAll(async () => {
    if (!connectionString) throw new Error('DATABASE_URL is required');
    process.env.WEBHOOK_SECRET_ENCRYPTION_KEY ??= encryptionKey;
    admin = postgres(connectionString, { max: 2, prepare: false });
    database = createDatabase(connectionString, { role: 'platform_app', maxConnections: 3 });
    const identityStore = new PersistentIdentityStore(database);
    const paymentStore = new PersistentPaymentStore(database);
    const inventoryStore = new PersistentInventoryStore(database);
    const webhookStore = new PersistentWebhookStore(database, encryptionKey);
    await admin`
      insert into users (id, oidc_issuer, oidc_subject, email, display_name)
      values
        (${userId}, 'http://integration.test/issuer', ${`cursor-${userId}`}, ${`cursor-${userId}@example.test`}, 'Cursor Owner'),
        (${memberUserId}, 'http://integration.test/issuer', ${`cursor-${memberUserId}`}, ${`cursor-${memberUserId}@example.test`}, 'Cursor Member')
    `;
    await admin`
      insert into organizations (id, slug, name)
      values (${tenantId}, ${slug}, 'Cursor Tenant')
    `;
    const branches = await admin<{ id: string }[]>`
      insert into branches (tenant_id, slug, name)
      values (${tenantId}, 'main', 'Cursor main')
      returning id
    `;
    branchId = branches[0]!.id;
    await admin`
      insert into memberships (tenant_id, user_id, role)
      values (${tenantId}, ${userId}, 'owner'), (${tenantId}, ${memberUserId}, 'operator')
    `;
    app = buildApp({
      allowDevLogin: true,
      store: identityStore,
      paymentStore,
      inventoryStore,
      webhookStore,
    });
    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/dev-login',
      payload: { userId },
    });
    expect(login.statusCode).toBe(200);
    cookie = sessionCookie(login);
  });

  afterAll(async () => {
    if (app) await app.close();
    if (database) await database.close();
    if (admin) {
      await admin`alter table audit_log disable trigger audit_log_no_delete`;
      await admin`delete from audit_log where tenant_id = ${tenantId}`;
      await admin`alter table audit_log enable trigger audit_log_no_delete`;
      await admin`delete from webhook_deliveries where tenant_id = ${tenantId}`;
      await admin`delete from webhook_endpoints where tenant_id = ${tenantId}`;
      await admin`delete from inventory_reservations where tenant_id = ${tenantId}`;
      await admin`delete from products where tenant_id = ${tenantId}`;
      await admin`delete from orders where tenant_id = ${tenantId}`;
      await admin`delete from memberships where tenant_id = ${tenantId}`;
      await admin`delete from branches where tenant_id = ${tenantId}`;
      await admin`delete from organizations where id = ${tenantId}`;
      await admin`delete from users where id in (${userId}, ${memberUserId})`;
      await admin.end({ timeout: 5 });
    }
  });

  it('returns every order that shares the cursor timestamp', async () => {
    const orderIds = [randomUUID(), randomUUID(), randomUUID()];
    // One transaction gives all three rows the same now() value; truncating it
    // to milliseconds would make the cursor skip the rest of that millisecond.
    await admin.begin(async (tx) => {
      for (const id of orderIds) {
        await tx`
          insert into orders (id, tenant_id, branch_id, status, amount_cents, currency, created_by, created_at)
          values (
            ${id},
            ${tenantId},
            ${branchId},
            'pending_payment',
            100,
            'USD',
            ${userId},
            date_trunc('milliseconds', now()) + interval '456 microseconds'
          )
        `;
      }
    });
    const stored = await admin<{ id: string; created_at: string }[]>`
      select id, created_at::text as created_at from orders where tenant_id = ${tenantId}
      order by created_at desc, id desc
    `;
    expect(stored.map((row) => row.id).sort()).toEqual([...orderIds].sort());
    expect(new Set(stored.map((row) => row.created_at)).size).toBe(1);
    expect(stored[0]?.created_at).toMatch(/\.\d{6}\+00$/);

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const query = cursor ? `?limit=1&cursor=${encodeURIComponent(cursor)}` : '?limit=1';
      const response = await app.inject({
        method: 'GET',
        url: `/v1/orders${query}`,
        headers: { host, cookie },
      });
      expect(response.statusCode).toBe(200);
      const body = response.json() as {
        data: Array<{ id: string }>;
        nextCursor: string | null;
      };
      expect(body.data.length).toBeLessThanOrEqual(1);
      seen.push(...body.data.map((order) => order.id));
      cursor = body.nextCursor;
      if (!cursor) break;
    }

    expect(cursor).toBeNull();
    expect(seen.sort()).toEqual([...orderIds].sort());
  });

  it('returns every reservation that shares the cursor timestamp', async () => {
    const productId = randomUUID();
    await admin`
      insert into products (id, tenant_id, sku, name)
      values (${productId}, ${tenantId}, 'cursor-sku', 'Cursor product')
    `;
    const reservationIds = [randomUUID(), randomUUID(), randomUUID()];
    await admin.begin(async (tx) => {
      for (const id of reservationIds) {
        await tx`
          insert into inventory_reservations (
            id, tenant_id, branch_id, product_id, quantity, status, expires_at, created_by, created_at
          )
          values (
            ${id},
            ${tenantId},
            ${branchId},
            ${productId},
            1,
            'active',
            now() + interval '15 minutes',
            ${userId},
            date_trunc('milliseconds', now()) + interval '654 microseconds'
          )
        `;
      }
    });

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const query = cursor ? `?limit=1&cursor=${encodeURIComponent(cursor)}` : '?limit=1';
      const response = await app.inject({
        method: 'GET',
        url: `/v1/inventory/reservations${query}`,
        headers: { host, cookie },
      });
      expect(response.statusCode).toBe(200);
      const body = response.json() as {
        data: Array<{ id: string }>;
        nextCursor: string | null;
      };
      seen.push(...body.data.map((reservation) => reservation.id));
      cursor = body.nextCursor;
      if (!cursor) break;
    }
    expect(cursor).toBeNull();
    expect(seen.sort()).toEqual([...reservationIds].sort());
  });

  it('accepts a cursor minted before the timestamp format changed', async () => {
    const [row] = await admin<{ id: string; created_at: string }[]>`
      select id, created_at::text as created_at from orders where tenant_id = ${tenantId}
      order by created_at desc, id desc limit 1
    `;
    expect(row).toBeDefined();
    const legacyCursor = Buffer.from(`${Date.parse(row!.created_at)}|${row!.id}`).toString(
      'base64url',
    );
    const response = await app.inject({
      method: 'GET',
      url: `/v1/orders?limit=1&cursor=${encodeURIComponent(legacyCursor)}`,
      headers: { host, cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(Array.isArray(response.json().data)).toBe(true);
  });

  it('paginates members without repeating the cached first page', async () => {
    const defaults = await app.inject({
      method: 'GET',
      url: '/v1/members',
      headers: { host, cookie },
    });
    expect(defaults.statusCode).toBe(200);
    expect(defaults.json().data).toHaveLength(2);
    expect(defaults.json().nextCursor).toBeNull();

    const first = await app.inject({
      method: 'GET',
      url: '/v1/members?limit=1',
      headers: { host, cookie },
    });
    expect(first.statusCode).toBe(200);
    expect(first.headers['x-cache']).toBe('MISS');
    const firstPage = first.json() as {
      data: Array<{ userId: string }>;
      nextCursor: string | null;
    };
    expect(firstPage.data).toHaveLength(1);
    expect(typeof firstPage.nextCursor).toBe('string');

    const cached = await app.inject({
      method: 'GET',
      url: '/v1/members?limit=1',
      headers: { host, cookie },
    });
    expect(cached.headers['x-cache']).toBe('HIT');
    expect(cached.json()).toEqual(firstPage);

    const second = await app.inject({
      method: 'GET',
      url: `/v1/members?limit=1&cursor=${encodeURIComponent(firstPage.nextCursor ?? '')}`,
      headers: { host, cookie },
    });
    expect(second.statusCode).toBe(200);
    expect(second.headers['x-cache']).toBe('MISS');
    const secondPage = second.json() as {
      data: Array<{ userId: string }>;
      nextCursor: string | null;
    };
    expect(secondPage.data).toHaveLength(1);
    expect(secondPage.nextCursor).toBeNull();
    expect([...firstPage.data, ...secondPage.data].map((member) => member.userId).sort()).toEqual(
      [userId, memberUserId].sort(),
    );
  });

  it('paginates audit rows that share one timestamp and stops on an exact page', async () => {
    const insertRows = (action: string, count: number) =>
      admin.begin(async (tx) => {
        for (let index = 0; index < count; index += 1) {
          await tx`
            insert into audit_log (tenant_id, actor_user_id, action, request_id, metadata, created_at)
            values (
              ${tenantId},
              ${userId},
              ${action},
              'cursor-integration',
              '{}'::jsonb,
              date_trunc('milliseconds', now()) + interval '789 microseconds'
            )
          `;
        }
      });

    await insertRows('cursor.audit', 3);
    const first = await app.inject({
      method: 'GET',
      url: '/v1/audit?limit=2&action=cursor.audit',
      headers: { host, cookie },
    });
    expect(first.statusCode).toBe(200);
    const firstPage = first.json() as {
      data: Array<{ id: string }>;
      nextCursor: string | null;
    };
    expect(firstPage.data).toHaveLength(2);
    expect(typeof firstPage.nextCursor).toBe('string');

    const second = await app.inject({
      method: 'GET',
      url: `/v1/audit?limit=2&action=cursor.audit&cursor=${encodeURIComponent(firstPage.nextCursor ?? '')}`,
      headers: { host, cookie },
    });
    expect(second.statusCode).toBe(200);
    const secondPage = second.json() as {
      data: Array<{ id: string }>;
      nextCursor: string | null;
    };
    expect(secondPage.data).toHaveLength(1);
    expect(secondPage.nextCursor).toBeNull();
    expect(new Set([...firstPage.data, ...secondPage.data].map((row) => row.id)).size).toBe(3);

    await insertRows('cursor.full', 2);
    const exact = await app.inject({
      method: 'GET',
      url: '/v1/audit?limit=2&action=cursor.full',
      headers: { host, cookie },
    });
    expect(exact.statusCode).toBe(200);
    expect(exact.json().data).toHaveLength(2);
    expect(exact.json().nextCursor).toBeNull();
  });

  it('paginates webhook deliveries that share one timestamp', async () => {
    const endpoint = await app.inject({
      method: 'POST',
      url: '/v1/webhooks/endpoints',
      headers: { host, cookie },
      payload: { url: 'https://example.test/paged', events: ['order.paid'] },
    });
    expect(endpoint.statusCode).toBe(201);
    const endpointId = endpoint.json().endpoint.id as string;
    await admin.begin(async (tx) => {
      for (let index = 0; index < 3; index += 1) {
        await tx`
          insert into webhook_deliveries (
            id, tenant_id, endpoint_id, delivery_key, event_id, event_type, payload, created_at
          )
          values (
            ${randomUUID()},
            ${tenantId},
            ${endpointId},
            ${`cursor-key-${index}`},
            ${`cursor-event-${index}`},
            'order.paid',
            '{}'::jsonb,
            date_trunc('milliseconds', now()) + interval '321 microseconds'
          )
        `;
      }
    });

    const first = await app.inject({
      method: 'GET',
      url: '/v1/webhooks/deliveries?limit=2',
      headers: { host, cookie },
    });
    expect(first.statusCode).toBe(200);
    const firstPage = first.json() as {
      data: Array<{ eventId: string }>;
      nextCursor: string | null;
    };
    expect(firstPage.data).toHaveLength(2);
    expect(typeof firstPage.nextCursor).toBe('string');

    const second = await app.inject({
      method: 'GET',
      url: `/v1/webhooks/deliveries?limit=2&cursor=${encodeURIComponent(firstPage.nextCursor ?? '')}`,
      headers: { host, cookie },
    });
    expect(second.statusCode).toBe(200);
    const secondPage = second.json() as {
      data: Array<{ eventId: string }>;
      nextCursor: string | null;
    };
    expect(secondPage.data).toHaveLength(1);
    expect(secondPage.nextCursor).toBeNull();
    expect(
      [...firstPage.data, ...secondPage.data].map((delivery) => delivery.eventId).sort(),
    ).toEqual(['cursor-event-0', 'cursor-event-1', 'cursor-event-2']);

    const exact = await app.inject({
      method: 'GET',
      url: '/v1/webhooks/deliveries?limit=3',
      headers: { host, cookie },
    });
    expect(exact.statusCode).toBe(200);
    expect(exact.json().data).toHaveLength(3);
    expect(exact.json().nextCursor).toBeNull();
  });
});
