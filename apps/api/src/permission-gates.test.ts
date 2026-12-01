import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { InMemoryIdentityStore } from './identity-store.js';

const ROLES = ['owner', 'admin', 'manager', 'operator', 'auditor'] as const;
type TestRole = (typeof ROLES)[number];

async function fixture(): Promise<{
  app: ReturnType<typeof buildApp>;
  headers: (role: TestRole) => Record<string, string>;
}> {
  const store = new InMemoryIdentityStore(true);
  for (const role of ROLES) {
    const userId = `user-gate-${role}`;
    store.users.set(userId, {
      id: userId,
      subject: userId,
      issuer: 'http://localhost:5556/dex',
      email: `${userId}@example.test`,
      displayName: userId,
      status: 'active',
      emailVerified: true,
    });
    store.memberships.set(`membership-gate-${role}`, {
      id: `membership-gate-${role}`,
      userId,
      organizationId: 'tenant-acme',
      role,
      status: 'active',
    });
  }
  const app = buildApp({ store, allowDevLogin: true });
  const cookies = new Map<TestRole, string>();
  for (const role of ROLES) {
    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/dev-login',
      payload: { userId: `user-gate-${role}` },
    });
    expect(response.statusCode).toBe(200);
    const raw = response.headers['set-cookie'];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value !== 'string') throw new Error('session_cookie_missing');
    cookies.set(role, value.split(';', 1)[0] ?? '');
  }
  return {
    app,
    headers: (role) => ({ host: 'acme.app.localhost', cookie: cookies.get(role) ?? '' }),
  };
}

describe('dedicated permissions for API keys, feature flags and the DLQ', () => {
  it('keeps API-key administration on api_keys:read/api_keys:manage', async () => {
    const { app, headers } = await fixture();
    try {
      for (const role of ['owner', 'admin'] as const) {
        const created = await app.inject({
          method: 'POST',
          url: '/v1/api-keys',
          headers: headers(role),
          payload: { name: `gate-${role}`, scopes: ['orders:read'] },
        });
        expect(created.statusCode, `create as ${role}`).toBe(201);
        const list = await app.inject({
          method: 'GET',
          url: '/v1/api-keys',
          headers: headers(role),
        });
        expect(list.statusCode, `list as ${role}`).toBe(200);
      }

      for (const role of ['manager', 'operator', 'auditor'] as const) {
        const list = await app.inject({
          method: 'GET',
          url: '/v1/api-keys',
          headers: headers(role),
        });
        expect(list.statusCode, `list as ${role}`).toBe(403);
        const created = await app.inject({
          method: 'POST',
          url: '/v1/api-keys',
          headers: headers(role),
          payload: { name: `denied-${role}`, scopes: ['orders:read'] },
        });
        expect(created.statusCode, `create as ${role}`).toBe(403);
      }
    } finally {
      await app.close();
    }
  });

  it('never lets an API key administer API keys, flags or the DLQ', async () => {
    const { app, headers } = await fixture();
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/v1/api-keys',
        headers: headers('owner'),
        payload: { name: 'machine', scopes: ['orders:read', 'audit:read', 'webhooks:manage'] },
      });
      expect(created.statusCode).toBe(201);
      const raw = created.json().raw as string;
      for (const url of ['/v1/api-keys', '/v1/flags', '/v1/dlq']) {
        const response = await app.inject({
          method: 'GET',
          url,
          headers: { host: 'acme.app.localhost', 'x-api-key': raw },
        });
        expect(response.statusCode, url).toBe(403);
      }
    } finally {
      await app.close();
    }
  });

  it('lets every role read flags but only owner/admin manage them', async () => {
    const { app, headers } = await fixture();
    try {
      for (const role of ROLES) {
        const list = await app.inject({
          method: 'GET',
          url: '/v1/flags',
          headers: headers(role),
        });
        expect(list.statusCode, `read as ${role}`).toBe(200);
        const single = await app.inject({
          method: 'GET',
          url: '/v1/flags/kill_orders_write',
          headers: headers(role),
        });
        expect(single.statusCode, `read one as ${role}`).toBe(200);
      }

      for (const role of ['owner', 'admin'] as const) {
        const update = await app.inject({
          method: 'PUT',
          url: '/v1/flags/gate_flag',
          headers: headers(role),
          payload: { enabled: true },
        });
        expect(update.statusCode, `manage as ${role}`).toBe(200);
      }

      for (const role of ['manager', 'operator', 'auditor'] as const) {
        const update = await app.inject({
          method: 'PUT',
          url: '/v1/flags/gate_flag',
          headers: headers(role),
          payload: { enabled: true },
        });
        expect(update.statusCode, `manage as ${role}`).toBe(403);
      }
    } finally {
      await app.close();
    }
  });

  it('keeps DLQ reads and mutations on dlq:read/dlq:manage', async () => {
    const { app, headers } = await fixture();
    try {
      for (const role of ['owner', 'admin'] as const) {
        for (const url of ['/v1/dlq', '/v1/admin/dlq']) {
          const list = await app.inject({ method: 'GET', url, headers: headers(role) });
          expect(list.statusCode, `${url} as ${role}`).toBe(200);
        }
        const replay = await app.inject({
          method: 'POST',
          url: '/v1/dlq/00000000-0000-4000-8000-000000000000/replay',
          headers: headers(role),
        });
        // The permission passes; the in-memory store has no such entry.
        expect(replay.statusCode).toBe(404);
        const discard = await app.inject({
          method: 'POST',
          url: '/v1/dlq/00000000-0000-4000-8000-000000000000/discard',
          headers: headers(role),
        });
        expect(discard.statusCode).toBe(404);
      }

      for (const role of ['manager', 'operator', 'auditor'] as const) {
        const list = await app.inject({
          method: 'GET',
          url: '/v1/dlq',
          headers: headers(role),
        });
        expect(list.statusCode, `list as ${role}`).toBe(403);
        for (const action of ['replay', 'discard'] as const) {
          const mutation = await app.inject({
            method: 'POST',
            url: `/v1/dlq/00000000-0000-4000-8000-000000000000/${action}`,
            headers: headers(role),
          });
          expect(mutation.statusCode, `${action} as ${role}`).toBe(403);
        }
      }
    } finally {
      await app.close();
    }
  });
});
