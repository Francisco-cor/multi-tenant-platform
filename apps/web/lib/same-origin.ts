import { normalizeHostWithPort, parseTenantHost } from './tenant';

export interface SameOriginInput {
  origin: string | null;
  secFetchSite: string | null;
  host: string | null;
  forwardedHost?: string | null;
  forwardedProto?: string | null;
  trustProxy?: boolean;
  baseDomain: string;
  allowlist?: readonly string[] | null;
}

function isLocalHost(host: string): boolean {
  const hostname = host.split(':')[0] ?? '';
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1';
}

/**
 * Rejects cross-site form posts by comparing the full browser origin
 * (scheme + host + port) with the tenant origin derived from the request.
 * Forwarded headers are only consulted when the deployment opts into
 * TRUST_PROXY=1; otherwise a client could choose the compared host.
 */
export function isSameOrigin(input: SameOriginInput): boolean {
  const fetchSite = input.secFetchSite?.trim().toLowerCase();
  if (fetchSite === 'same-origin') return true;

  if (!input.origin) return false;

  const forwardedHost = input.trustProxy ? input.forwardedHost : null;
  const requestHost = normalizeHostWithPort(forwardedHost || input.host);
  if (!requestHost) return false;

  const resolved = parseTenantHost(requestHost, input.baseDomain, {
    allowlist: input.allowlist ?? null,
  });
  if (!resolved.ok) return false;

  const forwardedProto = input.trustProxy
    ? input.forwardedProto?.split(',')[0]?.trim().toLowerCase()
    : undefined;
  const protocol =
    forwardedProto === 'http' || forwardedProto === 'https'
      ? forwardedProto
      : isLocalHost(requestHost)
        ? 'http'
        : 'https';

  try {
    const portIndex = requestHost.lastIndexOf(':');
    const port = portIndex === -1 ? '' : requestHost.slice(portIndex);
    const expected = new URL(`${protocol}://${resolved.tenant.host}${port}`);
    return new URL(input.origin).origin === expected.origin;
  } catch {
    return false;
  }
}
