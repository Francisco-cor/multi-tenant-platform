import { describe, expect, it } from 'vitest';
import { API_KEY_SCOPES } from '@platform/contracts';
import { buildApp } from './app.js';
import { InMemoryApiKeyStore, validateScopes } from './api-key-store.js';
import { InMemoryIdentityStore } from './identity-store.js';

async function ownerCookie(app: ReturnType<typeof buildApp>): Promise<string> {
  const login = await app.inject({
    method: 'POST',
    url: '/v1/auth/dev-login',
    payload: { userId: 'user-alice' },
  });
  expect(login.statusCode).toBe(200);
  const raw = login.headers['set-cookie'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') throw new Error('session_cookie_missing');
  const cookie = value.split(';', 1)[0] ?? '';
  const selected = await app.inject({
    method: 'POST',
    url: '/v1/auth/switch-organization',
    headers: { cookie },
    payload: { slug: 'acme' },
  });
  expect(selected.statusCode).toBe(200);
  return cookie;
}

describe('L-01 API key scopes share a single allowlist', () => {
  it('accepts exactly the contract scopes and names the offending value', () => {
    expect(() => validateScopes([...API_KEY_SCOPES])).not.toThrow();
    expect(() => validateScopes(['orders:destroy'])).toThrow('scope_invalid:orders:destroy');
    expect(() => validateScopes([])).toThrow('scopes_required');
  });

  it('rejects an unknown scope at the HTTP edge with 400 VALIDATION_ERROR', async () => {
    const app = buildApp({ allowDevLogin: true });
    try {
      const cookie = await ownerCookie(app);
      const response = await app.inject({
        method: 'POST',
        url: '/v1/api-keys',
        headers: { host: 'acme.app.localhost', cookie },
        payload: { name: 'bad-scope', scopes: ['orders:destroy'] },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('VALIDATION_ERROR');
    } finally {
      await app.close();
    }
  });

  it('maps a store-level scope rejection to 400 instead of 500', async () => {
    const store = new InMemoryIdentityStore(true);
    const apiKeyStore = new InMemoryApiKeyStore();
    // Simulate a path that bypasses the edge schema (or a future store caller).
    apiKeyStore.create = async () => {
      throw new Error('scope_invalid:orders:destroy');
    };
    const app = buildApp({ allowDevLogin: true, store, apiKeyStore });
    try {
      const cookie = await ownerCookie(app);
      const response = await app.inject({
        method: 'POST',
        url: '/v1/api-keys',
        headers: { host: 'acme.app.localhost', cookie },
        payload: { name: 'store-scope', scopes: ['orders:read'] },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('VALIDATION_ERROR');
      expect(response.json().error.message).toBe('Invalid API key scope');
    } finally {
      await app.close();
    }
  });
});
