import { cache } from 'react';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { ApiError, getAuthMe, getContext, selectTenant } from './api';
import { tenantBaseDomain } from './config';
import { readSessionToken } from './session';
import { normalizeBaseDomain, parseTenantHost, requestHostname, type TenantHost } from './tenant';
import type { AuthMe, TenantContext } from './types';

export interface TenantRequest {
  tenant: TenantHost;
  /** Host header value including the optional port, safe for absolute redirects. */
  host: string;
}

export interface PageContext extends TenantRequest {
  token: string;
  me: AuthMe;
  context: TenantContext;
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Awaits a request without rejecting, so a sibling request can still be awaited. */
function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ ok: true, value }),
    (error: unknown) => ({ ok: false, error }),
  );
}

/** Reads the tenant resolved by middleware; never trusts a client header. */
export const getTenantRequest = cache(async (): Promise<TenantRequest> => {
  const requestHeaders = await headers();
  const slug = requestHeaders.get('x-tenant-slug');
  const host = requestHeaders.get('x-tenant-host');
  const baseDomain =
    normalizeBaseDomain(requestHeaders.get('x-tenant-base-domain')) ?? tenantBaseDomain;
  if (!slug) {
    const resolved = parseTenantHost(requestHostname(requestHeaders), baseDomain);
    if (!resolved.ok) notFound();
    return { tenant: resolved.tenant, host: resolved.tenant.host };
  }
  if (!host) notFound();
  return {
    tenant: { slug, host, baseDomain },
    host,
  };
});

/**
 * Loads the authenticated tenant context for server components.
 * - no session → login
 * - API 401 → login (expired token)
 * - API 404 (unknown tenant) → tenant 404
 * - API 403/409/410 → thrown to error.tsx with an actionable message
 *
 * Auth and context run concurrently. `/v1/context` resolves the tenant from the
 * Host but rejects while the session's selected organization is another one, so
 * an org switch keeps `selectTenant` before the retry rather than racing it.
 */
export const getPageContext = cache(async (): Promise<PageContext> => {
  const { tenant, host } = await getTenantRequest();
  const token = await readSessionToken();
  if (!token) redirect('/login');

  const meOutcome = settle(getAuthMe(token));
  let contextOutcome = settle(getContext(token, host));

  const me = await meOutcome;
  if (!me.ok) {
    if (me.error instanceof ApiError && me.error.status === 401) {
      redirect('/login?error=session_expired');
    }
    throw me.error;
  }

  const membership = me.value.organizations.find(
    (organization) => organization.slug === tenant.slug,
  );
  if (!membership) {
    throw new ApiError(403, 'FORBIDDEN', 'No perteneces a esta organización.');
  }

  const switching = me.value.selectedOrganizationId !== membership.id;
  if (switching) {
    await selectTenant(token, tenant.slug, host).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 403) {
        throw new ApiError(403, 'FORBIDDEN', 'No puedes seleccionar esta organización.');
      }
      throw error;
    });
  }

  let settledContext = await contextOutcome;
  // The concurrent context request can have run before the selection changed.
  if (
    switching &&
    !settledContext.ok &&
    settledContext.error instanceof ApiError &&
    (settledContext.error.status === 403 || settledContext.error.status === 409)
  ) {
    contextOutcome = settle(getContext(token, host));
    settledContext = await contextOutcome;
  }
  if (!settledContext.ok) {
    if (settledContext.error instanceof ApiError) {
      if (settledContext.error.status === 401) redirect('/login?error=session_expired');
      if (settledContext.error.status === 404) notFound();
    }
    throw settledContext.error;
  }

  return { tenant, host, token, me: me.value, context: settledContext.value };
});
