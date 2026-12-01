import type { Permission } from '@platform/domain';

/**
 * Route → permission manifest for every authenticated tenant route.
 *
 * `route-permissions.test.ts` builds the real Fastify app and compares its
 * route table with this map. A new route has to be declared here (and reviewed
 * for the permission it enforces) or the test fails, and an entry that no
 * longer matches a route fails too. The permission strings are checked against
 * `PERMISSIONS` in `@platform/domain`.
 */
export const ROUTE_PERMISSIONS = {
  'GET /v1/context': 'organization:read',
  'GET /v1/organization': 'organization:read',

  'GET /v1/branches': 'branches:read',
  'POST /v1/branches': 'branches:create',
  'PATCH /v1/branches/{id}': 'branches:update',

  'GET /v1/members': 'members:read',
  'POST /v1/members/invitations': 'members:invite',
  'PATCH /v1/members/{membershipId}': 'members:update_role',
  'DELETE /v1/members/{membershipId}': 'members:remove',

  'GET /v1/inventory': 'inventory:read',
  'GET /v1/inventory/reservations': 'inventory:read',
  'POST /v1/inventory/reserve': 'inventory:reserve',
  'POST /v1/inventory/reservations/{id}/release': 'inventory:reserve',
  'POST /v1/inventory/reservations/{id}/consume': 'inventory:adjust',

  'GET /v1/orders': 'orders:read',
  'GET /v1/orders/{id}': 'orders:read',
  'GET /v1/orders/{id}/payments': 'orders:read',
  'GET /v1/payments/{id}': 'orders:read',
  'POST /v1/orders': 'orders:create',

  'GET /v1/webhooks/endpoints': 'webhooks:read',
  'GET /v1/webhooks/endpoints/{id}': 'webhooks:read',
  'POST /v1/webhooks/endpoints': 'webhooks:manage',
  'PATCH /v1/webhooks/endpoints/{id}': 'webhooks:manage',
  'DELETE /v1/webhooks/endpoints/{id}': 'webhooks:manage',
  'POST /v1/webhooks/endpoints/{id}/rotate-secret': 'webhooks:manage',
  'GET /v1/webhooks/deliveries': 'webhooks:read',
  'GET /v1/webhooks/deliveries/{id}': 'webhooks:read',
  'POST /v1/webhooks/deliveries/{id}/replay': 'webhooks:replay',

  'GET /v1/api-keys': 'api_keys:read',
  'POST /v1/api-keys': 'api_keys:manage',
  'DELETE /v1/api-keys/{id}': 'api_keys:manage',
  'POST /v1/api-keys/{id}/rotate': 'api_keys:manage',

  'GET /v1/automations': 'automations:read',
  'POST /v1/automations': 'automations:manage',

  'POST /v1/files/presigned-upload': 'files:upload',
  'POST /v1/files/presign': 'files:upload',
  'POST /v1/files/{id}/finalize': 'files:upload',
  'GET /v1/files': 'files:read',
  'GET /v1/files/{id}': 'files:read',
  'GET /v1/files/{id}/download': 'files:read',
  'GET /v1/files/{id}/presigned-download': 'files:read',

  'GET /v1/dlq': 'dlq:read',
  'GET /v1/admin/dlq': 'dlq:read',
  'POST /v1/dlq/{id}/replay': 'dlq:manage',
  'POST /v1/admin/dlq/{id}/replay': 'dlq:manage',
  'POST /v1/dlq/{id}/discard': 'dlq:manage',

  'GET /v1/flags': 'flags:read',
  'GET /v1/flags/{flag}': 'flags:read',
  'PUT /v1/flags/{flag}': 'flags:manage',

  'GET /v1/settings': 'organization:read',
  'PATCH /v1/settings': 'organization:update',

  'GET /v1/audit': 'audit:read',
} as const satisfies Record<string, Permission>;

export type ProtectedRoute = keyof typeof ROUTE_PERMISSIONS;

/**
 * Routes that are intentionally outside the permission matrix: public
 * health/metrics, authentication/meta endpoints, endpoints that authenticate
 * with an invitation token, server-side HMAC, or the organization bootstrap.
 */
export const PERMISSION_EXEMPT_ROUTES = [
  'GET /health/live',
  'GET /health/ready',
  'GET /health/startup',
  'GET /metrics',
  'GET /v1/meta',
  'GET /v1/auth/login',
  'GET /v1/auth/callback',
  'POST /v1/auth/dev-login',
  'GET /v1/auth/me',
  'POST /v1/auth/logout',
  'DELETE /v1/auth/sessions',
  'POST /v1/auth/refresh',
  'POST /v1/auth/switch-organization',
  'POST /v1/organizations',
  'POST /v1/members/invitations/{token}/accept',
  'POST /v1/webhooks/inbound',
  'POST /v1/webhooks/payments',
] as const;
