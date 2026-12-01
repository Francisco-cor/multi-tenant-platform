import { z } from 'zod';

/**
 * Scopes an API key may hold.
 *
 * This list is the real boundary: the store rejects anything outside it, the
 * HTTP schema validates against it, and `scripts/check-openapi.mjs` verifies
 * that the published `ApiKeyScope` enum matches it. Keeping the allowlist in
 * one place avoids the historical mismatch where the contract accepted any
 * string and the store answered with a 500.
 */
export const API_KEY_SCOPES = [
  'webhooks:read',
  'webhooks:manage',
  'orders:read',
  'orders:create',
  'inventory:read',
  'files:read',
  'files:upload',
  'audit:read',
  'automations:read',
  'automations:manage',
] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const ApiKeyScopeSchema = z.enum(API_KEY_SCOPES);

export function isApiKeyScope(value: unknown): value is ApiKeyScope {
  return typeof value === 'string' && (API_KEY_SCOPES as readonly string[]).includes(value);
}
