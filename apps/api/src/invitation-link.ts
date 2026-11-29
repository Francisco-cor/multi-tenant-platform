/**
 * Invitation links must land on the organization subdomain: the API resolves
 * the target tenant from the Host header when the token is accepted, and the
 * web middleware rejects tenant-less hosts.
 *
 * `WEB_PUBLIC_URL` is the base web origin (for example
 * `https://app.example.com`). A deployment that already points it at a single
 * tenant host keeps that host unchanged, which makes the helper safe for both
 * layouts.
 */

const TENANT_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

export function buildInvitationUrl(
  webPublicUrl: string,
  tenantSlug: string,
  rawToken: string,
): string {
  const slug = tenantSlug.trim().toLowerCase();
  if (!TENANT_SLUG_PATTERN.test(slug)) throw new Error('tenant_slug_invalid');

  const url = new URL(webPublicUrl);
  const hostname = url.hostname.toLowerCase();
  if (hostname !== slug && !hostname.startsWith(`${slug}.`)) {
    url.hostname = `${slug}.${hostname}`;
  }
  const basePath = url.pathname.replace(/\/+$/u, '');
  url.pathname = `${basePath}/invitations/${encodeURIComponent(rawToken)}`;
  url.search = '';
  url.hash = '';
  return url.toString();
}
