import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@platform/domain';
import { buildApp } from './app.js';
import { PERMISSION_EXEMPT_ROUTES, ROUTE_PERMISSIONS } from './route-permissions.js';

/**
 * Parse Fastify's printRoutes tree into `METHOD /path` entries. Kept in sync
 * with `scripts/check-openapi.mjs`, which uses the same shape to compare the
 * spec with the runtime table.
 */
function runtimeRoutes(output: string): Set<string> {
  const routes = new Set<string>();
  const stack: string[] = [];
  for (const line of output.split('\n')) {
    const match = line.match(/^((?:│ {3}| {4})*)(?:├── |└── )(.*)$/u);
    if (!match) continue;
    const depth = (match[1] ?? '').length / 4;
    const node = (match[2] ?? '').match(/^(.*?)(?: \(([A-Z, ]+)\))?$/u);
    if (!node) continue;
    const fragment = node[1] ?? '';
    const methods = node[2] ? node[2].split(',').map((method) => method.trim()) : [];
    stack.length = depth;
    stack[depth] = fragment;
    const path = stack.slice(0, depth + 1).join('');
    if (path.startsWith('*')) continue;
    for (const method of methods) {
      if (method === 'HEAD' || method === 'OPTIONS') continue;
      routes.add(`${method} ${path.replace(/:([A-Za-z0-9_]+)/gu, '{$1}')}`);
    }
  }
  return routes;
}

describe('route permission invariant', () => {
  it('declares a permission for every authenticated route and keeps the manifest honest', async () => {
    const app = buildApp({ allowDevLogin: false });
    try {
      await app.ready();
      const routes = runtimeRoutes(app.printRoutes({ commonPrefix: false }));
      const manifest = new Set(Object.keys(ROUTE_PERMISSIONS));
      const exempt = new Set<string>(PERMISSION_EXEMPT_ROUTES);

      // (a) Every runtime route is either declared with a permission or in the
      // explicit exemption list. A new route cannot ship silently unchecked.
      const undeclared = [...routes]
        .filter((route) => !manifest.has(route) && !exempt.has(route))
        .sort();
      expect(undeclared, 'routes without a permission manifest entry').toEqual([]);

      // (b) Every permission named by the manifest exists in the domain.
      const unknownPermissions = Object.entries(ROUTE_PERMISSIONS)
        .filter(([, permission]) => !(PERMISSIONS as readonly string[]).includes(permission))
        .map(([route, permission]) => `${route} -> ${permission}`);
      expect(unknownPermissions, 'manifest permissions missing from PERMISSIONS').toEqual([]);

      // (c) No stale entries: every declared route still exists, and the same
      // holds for the exemptions.
      expect(
        [...manifest].filter((route) => !routes.has(route)).sort(),
        'manifest entries without a runtime route',
      ).toEqual([]);
      expect(
        [...exempt].filter((route) => !routes.has(route)).sort(),
        'exemptions without a runtime route',
      ).toEqual([]);
      // An exempt route must not also claim a permission.
      expect(
        [...manifest].filter((route) => exempt.has(route)).sort(),
        'routes both exempt and permission-gated',
      ).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
