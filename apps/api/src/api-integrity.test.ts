import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';

function sessionCookie(response: { headers: Record<string, unknown> }): string {
  const value = response.headers['set-cookie'];
  const cookieValue = Array.isArray(value) ? value[0] : value;
  if (typeof cookieValue !== 'string') throw new Error('session_cookie_missing');
  const first = cookieValue.split(';', 1)[0];
  if (!first) throw new Error('session_cookie_missing');
  return first;
}

async function loginAs(app: ReturnType<typeof buildApp>, userId: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/v1/auth/dev-login', payload: { userId } });
  expect(res.statusCode).toBe(200);
  return sessionCookie(res);
}

/** Alice belongs to two organizations, so the session must select acme first. */
async function loginAsAcme(
  app: ReturnType<typeof buildApp>,
  userId: string,
): Promise<string> {
  const cookie = await loginAs(app, userId);
  const switched = await app.inject({
    method: 'POST',
    url: '/v1/auth/switch-organization',
    headers: { host: 'acme.app.localhost', cookie },
    payload: { slug: 'acme' },
  });
  expect(switched.statusCode).toBe(200);
  return cookie;
}

function orderPayload(overrides: Record<string, unknown> = {}) {
  return {
    branchId: 'branch-acme-main',
    amountCents: 1500,
    currency: 'USD',
    ...overrides,
  };
}

describe('API integrity contracts', () => {
  it('normalizes lowercase currency and rejects unknown ISO codes', async () => {
    const app = buildApp({ allowDevLogin: true });
    const cookie = await loginAsAcme(app, 'user-alice');

    const accepted = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: {
        host: 'acme.app.localhost',
        cookie,
        'idempotency-key': 'currency-normalization-0001',
      },
      payload: orderPayload({ currency: 'usd' }),
    });
    expect(accepted.statusCode).toBe(201);
    expect(accepted.json().order.currency).toBe('USD');

    const rejected = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: {
        host: 'acme.app.localhost',
        cookie,
        'idempotency-key': 'currency-normalization-0002',
      },
      payload: orderPayload({ currency: 'ABC' }),
    });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.json().error.code).toBe('VALIDATION_ERROR');
    await app.close();
  });

  it('binds an idempotency key to the acting user', async () => {
    const app = buildApp({ allowDevLogin: true });
    const alice = await loginAsAcme(app, 'user-alice');
    const operator = await loginAs(app, 'user-acme-only');

    const first = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: {
        host: 'acme.app.localhost',
        cookie: alice,
        'idempotency-key': 'shared-key-across-users-01',
      },
      payload: orderPayload({ amountCents: 2100 }),
    });
    expect(first.statusCode).toBe(201);

    const replay = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: {
        host: 'acme.app.localhost',
        cookie: operator,
        'idempotency-key': 'shared-key-across-users-01',
      },
      payload: orderPayload({ amountCents: 2100 }),
    });
    expect(replay.statusCode).toBe(409);
    expect(replay.json().error.code).toBe('CONFLICT');
    await app.close();
  });

  it('paginates orders with an opaque keyset cursor', async () => {
    const app = buildApp({ allowDevLogin: true });
    const cookie = await loginAs(app, 'user-acme-only');

    for (const [index, amount] of [100, 200, 300].entries()) {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/orders',
        headers: {
          host: 'acme.app.localhost',
          cookie,
          'idempotency-key': `pagination-order-key-${index}`,
        },
        payload: orderPayload({ amountCents: amount }),
      });
      expect(response.statusCode).toBe(201);
    }

    const firstPage = await app.inject({
      method: 'GET',
      url: '/v1/orders?limit=2',
      headers: { host: 'acme.app.localhost', cookie },
    });
    expect(firstPage.statusCode).toBe(200);
    const first = firstPage.json() as { data: unknown[]; nextCursor: string | null };
    expect(first.data).toHaveLength(2);
    expect(typeof first.nextCursor).toBe('string');

    const secondPage = await app.inject({
      method: 'GET',
      url: `/v1/orders?limit=2&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
      headers: { host: 'acme.app.localhost', cookie },
    });
    expect(secondPage.statusCode).toBe(200);
    const second = secondPage.json() as { data: unknown[]; nextCursor: string | null };
    expect(second.data).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    await app.close();
  });

  it('paginates reservations and returns their creation time', async () => {
    const app = buildApp({ allowDevLogin: true });
    const cookie = await loginAs(app, 'user-acme-only');

    for (const quantity of [1, 1]) {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/inventory/reserve',
        headers: { host: 'acme.app.localhost', cookie },
        payload: {
          branchId: 'branch-acme-main',
          productId: 'product-acme-1',
          quantity,
        },
      });
      expect(response.statusCode).toBe(201);
    }

    const page = await app.inject({
      method: 'GET',
      url: '/v1/inventory/reservations?limit=1',
      headers: { host: 'acme.app.localhost', cookie },
    });
    expect(page.statusCode).toBe(200);
    const body = page.json() as {
      data: Array<{ createdAt: number }>;
      nextCursor: string | null;
    };
    expect(body.data).toHaveLength(1);
    expect(typeof body.data[0]?.createdAt).toBe('number');
    expect(typeof body.nextCursor).toBe('string');
    await app.close();
  });
});
