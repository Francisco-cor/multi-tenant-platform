import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEV_TENANT_PROOF_SECRET } from './lib/config';
import { verifyTenantProof } from './lib/tenant-proof';

const BASE_DOMAIN = 'app.localhost';
const ACME_HOST = `acme.${BASE_DOMAIN}:3000`;

const localProfile = {
  NODE_ENV: 'development',
  SECURITY_PROFILE: 'development',
  TENANT_BASE_DOMAIN: BASE_DOMAIN,
  ALLOW_DEV_LOGIN: '1',
  INTERNAL_TENANT_SECRET: '',
};

const deployedProfile = {
  NODE_ENV: 'production',
  SECURITY_PROFILE: 'production',
  TENANT_BASE_DOMAIN: BASE_DOMAIN,
  ALLOW_DEV_LOGIN: '0',
  INTERNAL_TENANT_SECRET: '',
};

/** Load a fresh middleware instance so the posture reads the stubbed env. */
async function loadMiddleware(env: Record<string, string>): Promise<typeof import('./middleware')> {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return import('./middleware');
}

function requestTo(url: string, host: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(url, { headers: { host, ...headers } });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('middleware tenant resolution', () => {
  it('resolves a tenant from a real tenant host and signs with the local fallback', async () => {
    const { middleware } = await loadMiddleware(localProfile);
    const response = await middleware(
      requestTo(`http://${ACME_HOST}/login`, ACME_HOST),
    );

    expect(response.headers.get('x-tenant-slug')).toBe('acme');
    // Next forwards the override request headers to the downstream handler.
    expect(response.headers.get('x-middleware-request-x-tenant-slug')).toBe('acme');
    // The dead x-nonce header must not come back: Next reads the nonce from the
    // content-security-policy request header instead.
    expect(response.headers.get('x-middleware-request-x-nonce')).toBeNull();

    const csp = response.headers.get('content-security-policy') ?? '';
    expect(csp).toMatch(/script-src 'self' 'nonce-[0-9a-f]+' 'unsafe-eval'/u);
    expect(csp).not.toContain('strict-dynamic');

    const proof = response.headers.get('x-middleware-request-x-tenant-proof');
    expect(proof).toMatch(/^[0-9a-f]{64}$/u);
    expect(await verifyTenantProof(DEV_TENANT_PROOF_SECRET, 'acme', ACME_HOST, proof)).toBe(true);
  });

  it('recovers the tenant from matching headers on the loopback origin only', async () => {
    const { middleware } = await loadMiddleware(localProfile);
    const response = await middleware(
      requestTo('http://127.0.0.1:3000/login', '127.0.0.1:3000', {
        'x-tenant-host': ACME_HOST,
        'x-tenant-slug': 'acme',
      }),
    );

    expect(response.headers.get('x-tenant-slug')).toBe('acme');
    expect(response.headers.get('x-middleware-request-x-tenant-host')).toBe(`acme.${BASE_DOMAIN}`);
  });

  it('requires the loopback tenant headers to agree', async () => {
    const { middleware } = await loadMiddleware(localProfile);
    const mismatched = await middleware(
      requestTo('http://127.0.0.1:3000/login', '127.0.0.1:3000', {
        'x-tenant-host': ACME_HOST,
        'x-tenant-slug': 'contoso',
      }),
    );
    const missingSlug = await middleware(
      requestTo('http://127.0.0.1:3000/login', '127.0.0.1:3000', { 'x-tenant-host': ACME_HOST }),
    );

    for (const response of [mismatched, missingSlug]) {
      expect(response.headers.get('x-tenant-slug')).toBeNull();
      expect(response.headers.get('x-middleware-rewrite')).toContain('/status/404');
    }
  });

  it('ignores forged tenant headers on a non-loopback host', async () => {
    const { middleware } = await loadMiddleware(localProfile);
    const response = await middleware(
      requestTo('http://evil.example:3000/login', 'evil.example:3000', {
        'x-tenant-host': ACME_HOST,
        'x-tenant-slug': 'acme',
      }),
    );

    expect(response.headers.get('x-tenant-slug')).toBeNull();
    expect(response.headers.get('x-middleware-rewrite')).toContain('/status/404');
  });

  it('refuses to sign a deployed request without a tenant-proof secret', async () => {
    const { middleware } = await loadMiddleware(deployedProfile);
    const response = await middleware(requestTo(`http://${ACME_HOST}/login`, ACME_HOST));

    expect(response.headers.get('x-tenant-slug')).toBe('acme');
    expect(response.headers.get('x-middleware-request-x-tenant-proof')).toBeNull();

    const csp = response.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('signs a proof the BFF can verify when deployed with a secret', async () => {
    const secret = 'e2e-tenant-proof-secret-value';
    const { middleware } = await loadMiddleware({
      ...deployedProfile,
      INTERNAL_TENANT_SECRET: secret,
    });
    const response = await middleware(requestTo(`http://${ACME_HOST}/login`, ACME_HOST));

    const proof = response.headers.get('x-middleware-request-x-tenant-proof');
    expect(proof).toMatch(/^[0-9a-f]{64}$/u);
    expect(await verifyTenantProof(secret, 'acme', ACME_HOST, proof)).toBe(true);
    expect(await verifyTenantProof(secret, 'contoso', ACME_HOST, proof)).toBe(false);
    expect(await verifyTenantProof(secret, 'acme', `acme.${BASE_DOMAIN}`, proof)).toBe(false);
  });
});
