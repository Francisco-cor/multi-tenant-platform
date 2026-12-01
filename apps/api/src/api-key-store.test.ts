import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  API_KEY_LAST_USED_THROTTLE_MS,
  InMemoryApiKeyStore,
  shouldRefreshLastUsed,
} from './api-key-store.js';

const context = { tenantId: 'tenant-a', requestId: 'api-key-store-unit' };

afterEach(() => {
  vi.useRealTimers();
});

describe('API key last-used throttling (B-12)', () => {
  it('writes the first use and then at most one refresh per window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'));
    const store = new InMemoryApiKeyStore();
    const { record, raw } = await store.create(context, {
      name: 'orders-reader',
      scopes: ['orders:read'],
      createdBy: 'user-1',
    });

    const firstUsedAt = (await store.verify(record.prefix, raw, 'tenant-a'))?.lastUsedAt;
    expect(firstUsedAt).toBe(Date.now());

    vi.advanceTimersByTime(1_000);
    const throttled = await store.verify(record.prefix, raw, 'tenant-a');
    expect(throttled?.lastUsedAt).toBe(firstUsedAt);

    vi.advanceTimersByTime(API_KEY_LAST_USED_THROTTLE_MS);
    const refreshed = await store.verify(record.prefix, raw, 'tenant-a');
    expect(refreshed?.lastUsedAt).toBe((firstUsedAt ?? 0) + 1_000 + API_KEY_LAST_USED_THROTTLE_MS);
  });
});

describe('shouldRefreshLastUsed', () => {
  it('refreshes a null timestamp and waits for the window afterwards', () => {
    const now = 1_800_000_000_000;
    expect(shouldRefreshLastUsed(null, now)).toBe(true);
    expect(shouldRefreshLastUsed(now - 1_000, now)).toBe(false);
    expect(shouldRefreshLastUsed(now - API_KEY_LAST_USED_THROTTLE_MS, now)).toBe(true);
    expect(shouldRefreshLastUsed(now - 500, now, 0)).toBe(true);
  });
});
