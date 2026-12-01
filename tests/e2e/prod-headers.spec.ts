import { test, expect } from '@playwright/test';

const BASE_DOMAIN = process.env.TENANT_BASE_DOMAIN || 'app.localhost';

/**
 * The web origin is Playwright's `baseURL` (from `PROD_WEB_URL` in
 * playwright.prod.config.ts), the same value the webServer listens on. Never
 * read a second URL variable here: doing so once made a custom port fail with
 * connection refused or, worse, pass against a stale server.
 */
function urlForHostname(baseURL: string | undefined, hostname: string): string {
  if (!baseURL) throw new Error('playwright.prod.config.ts must set use.baseURL');
  const url = new URL(baseURL);
  url.hostname = hostname;
  return url.origin;
}

/**
 * Runs against `next start` with a production-like posture. Dev-login is
 * disabled in production, so this spec only asserts the edges every anonymous
 * request sees.
 */
test.describe('production response headers', () => {
  test('tenant HTML is private, CSP-locked, framed-deny and HSTS', async ({ request, baseURL }) => {
    const response = await request.get(`${urlForHostname(baseURL, `acme.${BASE_DOMAIN}`)}/login`);
    expect(response.status()).toBe(200);
    const headers = response.headers();

    expect(headers['strict-transport-security']).toContain('max-age=31536000');
    expect(headers['strict-transport-security']).toContain('includeSubDomains');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['x-powered-by']).toBeUndefined();

    const csp = headers['content-security-policy'] ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'nonce-");
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain('upgrade-insecure-requests');

    const cacheControl = headers['cache-control'] ?? '';
    expect(cacheControl).toContain('private');
    expect(cacheControl).toContain('no-store');
  });

  test('unknown tenant host is still a 404 in production', async ({ request, baseURL }) => {
    const response = await request.get(`${urlForHostname(baseURL, BASE_DOMAIN)}/`);
    expect(response.status()).toBe(404);
    const headers = response.headers();
    expect(headers['cache-control']).toContain('no-store');
    expect(headers['x-robots-tag']).toContain('noindex');
  });
});
