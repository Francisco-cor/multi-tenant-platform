import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';

function sessionCookie(response: { headers: Record<string, unknown> }): string {
  const value = response.headers['set-cookie'];
  const cookieValue = Array.isArray(value) ? value[0] : value;
  if (typeof cookieValue !== 'string') throw new Error('session_cookie_missing');
  return cookieValue.split(';', 1)[0] ?? '';
}

async function loginAs(app: ReturnType<typeof buildApp>, userId: string): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/dev-login',
    payload: { userId },
  });
  expect(response.statusCode).toBe(200);
  return sessionCookie(response);
}

async function selectAcme(app: ReturnType<typeof buildApp>, cookie: string): Promise<void> {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/switch-organization',
    headers: { cookie },
    payload: { slug: 'acme' },
  });
  expect(response.statusCode).toBe(200);
}

describe('tenant settings routes', () => {
  it('returns defaults, persists a partial update and audits it', async () => {
    const app = buildApp({ allowDevLogin: true });
    const cookie = await loginAs(app, 'user-alice');
    await selectAcme(app, cookie);

    const initial = await app.inject({
      method: 'GET',
      url: '/v1/settings',
      headers: { host: 'acme.app.localhost', cookie },
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({
      settings: {
        locale: 'en',
        timezone: 'UTC',
        displayName: null,
        primaryColor: null,
        logoUrl: null,
        updatedAt: null,
      },
    });

    const updated = await app.inject({
      method: 'PATCH',
      url: '/v1/settings',
      headers: { host: 'acme.app.localhost', cookie },
      payload: {
        locale: 'es',
        timezone: 'Europe/Madrid',
        displayName: 'Acme Labs',
        primaryColor: '#2563EB',
        logoUrl: 'https://cdn.example.test/logo.svg',
      },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      settings: {
        locale: 'es',
        timezone: 'Europe/Madrid',
        displayName: 'Acme Labs',
        primaryColor: '#2563eb',
        logoUrl: 'https://cdn.example.test/logo.svg',
      },
    });

    const reread = await app.inject({
      method: 'GET',
      url: '/v1/settings',
      headers: { host: 'acme.app.localhost', cookie },
    });
    expect(reread.json()).toMatchObject({
      settings: { displayName: 'Acme Labs', locale: 'es' },
    });

    const cleared = await app.inject({
      method: 'PATCH',
      url: '/v1/settings',
      headers: { host: 'acme.app.localhost', cookie },
      payload: { displayName: null },
    });
    expect(cleared.json()).toMatchObject({
      settings: { displayName: null, locale: 'es', timezone: 'Europe/Madrid' },
    });

    const audit = await app.inject({
      method: 'GET',
      url: '/v1/audit',
      headers: { host: 'acme.app.localhost', cookie },
    });
    expect(audit.statusCode).toBe(200);
    const actions = (audit.json() as { data: Array<{ action: string }> }).data.map(
      (entry) => entry.action,
    );
    expect(actions).toContain('tenant_settings.updated');

    await app.close();
  });

  it('lets readers read and rejects writes from a non-updater role', async () => {
    const app = buildApp({ allowDevLogin: true });
    const operator = await loginAs(app, 'user-acme-only');
    await selectAcme(app, operator);

    const read = await app.inject({
      method: 'GET',
      url: '/v1/settings',
      headers: { host: 'acme.app.localhost', cookie: operator },
    });
    expect(read.statusCode).toBe(200);

    const write = await app.inject({
      method: 'PATCH',
      url: '/v1/settings',
      headers: { host: 'acme.app.localhost', cookie: operator },
      payload: { displayName: 'Nope' },
    });
    expect(write.statusCode).toBe(403);

    await app.close();
  });

  it('validates locale, timezone, color and logo URL', async () => {
    const app = buildApp({ allowDevLogin: true });
    const cookie = await loginAs(app, 'user-alice');
    await selectAcme(app, cookie);
    const cases = [
      { locale: 'ES' },
      { locale: 'english' },
      { timezone: 'Mars/Olympus' },
      { primaryColor: 'red' },
      { primaryColor: '#12345' },
      { logoUrl: 'javascript:alert(1)' },
      { logoUrl: 'not-a-url' },
      { unexpected: true },
    ];
    for (const payload of cases) {
      const response = await app.inject({
        method: 'PATCH',
        url: '/v1/settings',
        headers: { host: 'acme.app.localhost', cookie },
        payload,
      });
      expect(response.statusCode, `${JSON.stringify(payload)} -> ${response.body}`).toBe(400);
    }
    await app.close();
  });
});
