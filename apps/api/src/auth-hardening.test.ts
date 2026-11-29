import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';

function sessionCookie(response: { headers: Record<string, unknown> }): string {
  const value = response.headers['set-cookie'];
  const cookieValue = Array.isArray(value) ? value[0] : value;
  if (typeof cookieValue !== 'string') throw new Error('session_cookie_missing');
  const first = cookieValue.split(';', 1)[0];
  if (!first) throw new Error('session_cookie_missing');
  return first;
}

describe('auth hardening', () => {
  const originalWebUrl = process.env.WEB_PUBLIC_URL;
  afterEach(() => {
    if (originalWebUrl === undefined) delete process.env.WEB_PUBLIC_URL;
    else process.env.WEB_PUBLIC_URL = originalWebUrl;
  });

  it('refuses developer login from a non-loopback address', async () => {
    const app = buildApp({ allowDevLogin: true });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/dev-login',
      payload: { userId: 'user-acme-only' },
      remoteAddress: '203.0.113.10',
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('FORBIDDEN');
    await app.close();
  });

  it('refuses developer login when the public URL is not local', async () => {
    process.env.WEB_PUBLIC_URL = 'https://app.example.com';
    const app = buildApp({ allowDevLogin: true });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/dev-login',
      payload: { userId: 'user-acme-only' },
    });
    expect(response.statusCode).toBe(403);
    await app.close();
  });

  it('requires CSRF even when a Bearer header accompanies the session cookie', async () => {
    const app = buildApp({ allowDevLogin: true });
    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/dev-login',
      payload: { userId: 'user-acme-only' },
    });
    const cookie = sessionCookie(login);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/organizations',
      headers: {
        host: 'acme.app.localhost',
        cookie,
        authorization: 'Bearer attacker-supplied',
        origin: 'http://app.localhost:3000',
      },
      payload: { name: 'Other', slug: 'other' },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('CSRF_TOKEN_INVALID');
    await app.close();
  });

  it('clears the OIDC state cookie on a failed callback', async () => {
    const app = buildApp({ allowDevLogin: true });
    const response = await app.inject({
      method: 'GET',
      url: '/v1/auth/callback?error=access_denied&state=abc',
      headers: {
        host: 'api.localhost',
        cookie: 'oidc_state=abc',
      },
    });
    expect(response.statusCode).toBe(400);
    const setCookie = response.headers['set-cookie'];
    const cookies = Array.isArray(setCookie) ? setCookie.join(';') : String(setCookie);
    expect(cookies).toContain('oidc_state=;');
    await app.close();
  });
});
