import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@platform/domain';
import { API_KEY_SCOPES, isApiKeyScope } from './api-keys.js';

describe('API key scopes', () => {
  it('are domain permissions, so an API key can never hold an unknown capability', () => {
    for (const scope of API_KEY_SCOPES) {
      expect(PERMISSIONS, scope).toContain(scope);
    }
  });

  it('reject values outside the allowlist', () => {
    expect(isApiKeyScope('orders:read')).toBe(true);
    expect(isApiKeyScope('orders:destroy')).toBe(false);
    expect(isApiKeyScope('')).toBe(false);
    expect(isApiKeyScope(null)).toBe(false);
  });
});
