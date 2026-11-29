import { headers } from 'next/headers';
import { tenantAllowlist, tenantBaseDomain } from './config';
import { isSameOrigin } from './same-origin';
import { normalizeHostWithPort, parseTenantHost } from './tenant';

/** Rejects cross-site form posts. Server actions also get Next's built-in check. */
export function isSameOriginRequest(request: Request): boolean {
  const trustProxy = process.env.TRUST_PROXY === '1';
  return isSameOrigin({
    origin: request.headers.get('origin'),
    secFetchSite: request.headers.get('sec-fetch-site'),
    host: request.headers.get('host'),
    forwardedHost: request.headers.get('x-forwarded-host'),
    forwardedProto: request.headers.get('x-forwarded-proto'),
    trustProxy,
    baseDomain: tenantBaseDomain,
    allowlist: tenantAllowlist,
  });
}

function isLocalHost(host: string): boolean {
  const hostname = host.split(':')[0] ?? '';
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1';
}

async function currentTenantOriginInternal(): Promise<string> {
  const requestHeaders = await headers();
  const host = normalizeHostWithPort(
    requestHeaders.get('x-tenant-host') ?? requestHeaders.get('host'),
  );
  const trustProxy = process.env.TRUST_PROXY === '1';
  const forwardedProto = trustProxy
    ? requestHeaders.get('x-forwarded-proto')?.split(',')[0]?.trim()
    : undefined;
  const protocol = forwardedProto ?? (host && isLocalHost(host) ? 'http' : 'https');
  return `${protocol}://${host ?? tenantBaseDomain}`;
}

export async function currentTenantOrigin(): Promise<string> {
  return currentTenantOriginInternal();
}

/**
 * Absolute URL on the current tenant host. Never derive redirects from
 * `request.url`: Next dev and some proxies expose the listener address
 * (0.0.0.0) there, which would send the browser to a host that fails tenant
 * resolution.
 */
export async function tenantUrl(path: string): Promise<URL> {
  const origin = await currentTenantOriginInternal();
  return new URL(path, origin.endsWith('/') ? origin : `${origin}/`);
}

/**
 * Absolute URL of the same page on another tenant host. The base domain is
 * always the server-configured one; the slug is validated (format, reserved
 * names and allowlist) before it is used to build a redirect target.
 */
export async function tenantOrigin(slug: string): Promise<string> {
  const resolved = parseTenantHost(`${slug}.${tenantBaseDomain}`, tenantBaseDomain, {
    allowlist: tenantAllowlist,
  });
  if (!resolved.ok) throw new Error(`Invalid tenant slug: ${slug}`);

  const requestHeaders = await headers();
  const trustProxy = process.env.TRUST_PROXY === '1';
  const currentHost = normalizeHostWithPort(
    (trustProxy ? requestHeaders.get('x-forwarded-host') : null) ?? requestHeaders.get('host'),
  );
  const port = currentHost?.split(':')[1];
  const target = port ? `${resolved.tenant.host}:${port}` : resolved.tenant.host;
  const origin = await currentTenantOriginInternal();
  const scheme = origin.slice(0, origin.indexOf(':'));
  return `${scheme}://${target}`;
}
