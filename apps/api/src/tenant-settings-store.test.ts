import { describe, expect, it } from 'vitest';
import { InMemoryTenantSettingsStore, defaultTenantSettings } from './tenant-settings-store.js';

describe('in-memory tenant settings store', () => {
  it('returns platform defaults until a tenant saves values', async () => {
    const store = new InMemoryTenantSettingsStore();
    const tenantId = crypto.randomUUID();
    await expect(store.get({ tenantId, requestId: 'settings' })).resolves.toEqual(
      defaultTenantSettings(tenantId),
    );
  });

  it('stores one value set per tenant', async () => {
    const store = new InMemoryTenantSettingsStore();
    const tenantA = crypto.randomUUID();
    const tenantB = crypto.randomUUID();
    const saved = await store.put(
      { tenantId: tenantA, requestId: 'settings', userId: crypto.randomUUID() },
      {
        locale: 'es',
        timezone: 'Europe/Madrid',
        displayName: 'Acme Labs',
        primaryColor: '#2563eb',
        logoUrl: 'https://cdn.example.test/logo.svg',
      },
      undefined,
    );
    expect(saved).toMatchObject({
      tenantId: tenantA,
      locale: 'es',
      timezone: 'Europe/Madrid',
      displayName: 'Acme Labs',
      primaryColor: '#2563eb',
    });
    expect(saved.updatedAt).not.toBeNull();
    expect(saved.updatedBy).not.toBeNull();

    await expect(store.get({ tenantId: tenantA, requestId: 'read' })).resolves.toEqual(saved);
    await expect(store.get({ tenantId: tenantB, requestId: 'read' })).resolves.toEqual(
      defaultTenantSettings(tenantB),
    );
  });
});
