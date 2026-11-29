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

async function login(app: ReturnType<typeof buildApp>, userId: string): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/dev-login',
    payload: { userId },
  });
  expect(response.statusCode).toBe(200);
  return sessionCookie(response);
}

async function loginAsAcmeOwner(app: ReturnType<typeof buildApp>): Promise<string> {
  const cookie = await login(app, 'user-alice');
  const switched = await app.inject({
    method: 'POST',
    url: '/v1/auth/switch-organization',
    headers: { host: 'acme.app.localhost', cookie },
    payload: { slug: 'acme' },
  });
  expect(switched.statusCode).toBe(200);
  return cookie;
}

async function reserve(
  app: ReturnType<typeof buildApp>,
  cookie: string,
  quantity: number,
): Promise<{ id: string; quantity: number }> {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/inventory/reserve',
    headers: { host: 'acme.app.localhost', cookie },
    payload: { branchId: 'branch-acme-main', productId: 'product-acme-1', quantity },
  });
  expect(response.statusCode).toBe(201);
  return response.json().reservation as { id: string; quantity: number };
}

async function available(app: ReturnType<typeof buildApp>, cookie: string): Promise<number> {
  const response = await app.inject({
    method: 'GET',
    url: '/v1/inventory?branchId=branch-acme-main',
    headers: { host: 'acme.app.localhost', cookie },
  });
  expect(response.statusCode).toBe(200);
  const body = response.json() as { items: Array<{ available: number }> };
  return body.items[0]?.available ?? -1;
}

describe('order and inventory link', () => {
  it('links a reservation to the order and consumes it without changing stock twice', async () => {
    const app = buildApp({ allowDevLogin: true });
    const cookie = await loginAsAcmeOwner(app);
    expect(await available(app, cookie)).toBe(10);

    const reservation = await reserve(app, cookie, 2);
    expect(await available(app, cookie)).toBe(8);

    const order = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: {
        host: 'acme.app.localhost',
        cookie,
        'idempotency-key': 'order-with-reservation-0001',
      },
      payload: {
        branchId: 'branch-acme-main',
        amountCents: 4200,
        currency: 'USD',
        reservationId: reservation.id,
      },
    });
    expect(order.statusCode).toBe(201);
    const orderId = order.json().order.id as string;

    const list = await app.inject({
      method: 'GET',
      url: '/v1/inventory/reservations',
      headers: { host: 'acme.app.localhost', cookie },
    });
    const reservations = list.json().data as Array<{ id: string; orderId: string | null }>;
    expect(reservations.find((item) => item.id === reservation.id)?.orderId).toBe(orderId);

    const consumed = await app.inject({
      method: 'POST',
      url: `/v1/inventory/reservations/${reservation.id}/consume`,
      headers: { host: 'acme.app.localhost', cookie },
    });
    expect(consumed.statusCode).toBe(200);
    expect(consumed.json().reservation.status).toBe('consumed');
    expect(await available(app, cookie)).toBe(8);
    await app.close();
  });

  it('releases a reservation and restores stock once', async () => {
    const app = buildApp({ allowDevLogin: true });
    const cookie = await loginAsAcmeOwner(app);
    const reservation = await reserve(app, cookie, 3);
    expect(await available(app, cookie)).toBe(7);

    const released = await app.inject({
      method: 'POST',
      url: `/v1/inventory/reservations/${reservation.id}/release`,
      headers: { host: 'acme.app.localhost', cookie },
    });
    expect(released.statusCode).toBe(200);
    expect(released.json().reservation.status).toBe('released');
    expect(await available(app, cookie)).toBe(10);

    const again = await app.inject({
      method: 'POST',
      url: `/v1/inventory/reservations/${reservation.id}/release`,
      headers: { host: 'acme.app.localhost', cookie },
    });
    expect(again.statusCode).toBe(409);
    expect(await available(app, cookie)).toBe(10);
    await app.close();
  });

  it('rejects an order that references an unknown reservation', async () => {
    const app = buildApp({ allowDevLogin: true });
    const cookie = await loginAsAcmeOwner(app);
    const order = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: {
        host: 'acme.app.localhost',
        cookie,
        'idempotency-key': 'order-with-invalid-reservation-1',
      },
      payload: {
        branchId: 'branch-acme-main',
        amountCents: 1000,
        currency: 'USD',
        reservationId: 'res_missing',
      },
    });
    expect(order.statusCode).toBe(409);
    await app.close();
  });
});
