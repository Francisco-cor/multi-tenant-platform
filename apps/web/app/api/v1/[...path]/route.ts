import { NextResponse } from 'next/server';
import { apiBaseUrl, internalTenantSecret, tenantAllowlist, tenantBaseDomain } from '@/lib/config';
import { MAX_PROXY_BODY_BYTES, UPSTREAM_TIMEOUT_MS } from '@/lib/api-limits';
import { verifyTenantProof } from '@/lib/tenant-proof';
import { apiTransport, UpstreamResponseTooLargeError } from '@/lib/api-transport';
import { isSameOriginRequest } from '@/lib/request';
import { readSessionToken } from '@/lib/session';
import { parseTenantHost } from '@/lib/tenant';

export const dynamic = 'force-dynamic';

const FORWARDED_REQUEST_HEADERS = [
  'content-type',
  'accept',
  'idempotency-key',
  'x-request-id',
  'traceparent',
];

function isAllowedContentType(value: string): boolean {
  const [mime = ''] = value.split(';');
  const normalized = mime.trim().toLowerCase();
  return (
    normalized === 'application/json' ||
    normalized.endsWith('+json') ||
    normalized === 'text/plain' ||
    normalized === 'text/csv'
  );
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
): NextResponse {
  return NextResponse.json(
    { error: { code, message } },
    {
      status,
      headers: {
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'x-request-id': requestId,
      },
    },
  );
}

function logUpstreamFailure(entry: Record<string, unknown>): void {
  console.error(JSON.stringify({ level: 'error', event: 'bff_upstream_failure', ...entry }));
}

async function readBodyWithLimit(request: Request, limit: number): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

async function proxy(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const requestId = request.headers.get('x-request-id') ?? crypto.randomUUID();
  const method = request.method.toUpperCase();

  if (method !== 'GET' && method !== 'HEAD' && !isSameOriginRequest(request)) {
    return errorResponse(403, 'CSRF_REJECTED', 'Cross-site request rejected', requestId);
  }

  const token = await readSessionToken();
  if (!token) {
    return errorResponse(401, 'UNAUTHORIZED', 'Authentication required', requestId);
  }

  const rawHost = request.headers.get('x-tenant-host');
  if (!rawHost) {
    return errorResponse(400, 'TENANT_REQUIRED', 'A valid tenant host is required', requestId);
  }
  const tenant = parseTenantHost(rawHost, tenantBaseDomain, { allowlist: tenantAllowlist });
  if (!tenant.ok) {
    return errorResponse(404, 'TENANT_NOT_FOUND', 'Unknown tenant host', requestId);
  }
  const proofSlug = request.headers.get('x-tenant-slug');
  if (!proofSlug || proofSlug !== tenant.tenant.slug) {
    return errorResponse(403, 'TENANT_PROOF_INVALID', 'Tenant headers do not match', requestId);
  }
  if (!internalTenantSecret) {
    return errorResponse(
      503,
      'TENANT_PROOF_UNCONFIGURED',
      'Tenant proof secret is not configured',
      requestId,
    );
  }
  const proof = request.headers.get('x-tenant-proof');
  if (!(await verifyTenantProof(internalTenantSecret, proofSlug, rawHost, proof))) {
    return errorResponse(403, 'TENANT_PROOF_INVALID', 'Tenant proof is invalid', requestId);
  }

  const { path } = await context.params;
  const encodedPath = path.map(encodeURIComponent).join('/');
  const target = new URL(`${apiBaseUrl}/v1/${encodedPath}`);
  for (const [key, value] of new URL(request.url).searchParams)
    target.searchParams.append(key, value);

  const headers = new Headers({
    host: tenant.tenant.host,
    authorization: `Bearer ${token}`,
    accept: 'application/json',
  });
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  const hasBody = method !== 'GET' && method !== 'HEAD';
  const declaredLength = Number(request.headers.get('content-length'));
  if (hasBody && Number.isFinite(declaredLength) && declaredLength > MAX_PROXY_BODY_BYTES) {
    return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large', requestId);
  }

  let body: Uint8Array | undefined;
  if (hasBody) {
    try {
      const buffered = await readBodyWithLimit(request, MAX_PROXY_BODY_BYTES);
      if (!buffered) {
        return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large', requestId);
      }
      body = buffered;
    } catch {
      return errorResponse(400, 'INVALID_BODY', 'The request body could not be read', requestId);
    }
  }

  const startedAt = Date.now();
  const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  let upstream: Response;
  try {
    // apiTransport forwards over node:http because undici ignores a custom Host,
    // and tenant resolution depends on the original browser Host.
    upstream = await apiTransport(target, {
      method,
      headers,
      signal,
      ...(body !== undefined ? { body } : {}),
    });
  } catch (error) {
    const elapsedMs = Date.now() - startedAt;
    if (error instanceof UpstreamResponseTooLargeError) {
      logUpstreamFailure({
        requestId,
        tenant: tenant.tenant.slug,
        method,
        path: `/${encodedPath}`,
        elapsedMs,
        status: 502,
        errorCode: 'UPSTREAM_RESPONSE_TOO_LARGE',
        errorName: error.name,
      });
      return errorResponse(
        502,
        'UPSTREAM_RESPONSE_TOO_LARGE',
        'The API response is too large',
        requestId,
      );
    }
    const errorCode = (error as NodeJS.ErrnoException).code;
    const timedOut = signal.aborted;
    const unavailable =
      errorCode === 'ECONNREFUSED' ||
      errorCode === 'ENOTFOUND' ||
      errorCode === 'EAI_AGAIN' ||
      errorCode === 'EHOSTUNREACH';
    const status = timedOut ? 504 : unavailable ? 503 : 502;
    const code = timedOut
      ? 'UPSTREAM_TIMEOUT'
      : unavailable
        ? 'UPSTREAM_UNAVAILABLE'
        : 'UPSTREAM_ERROR';
    logUpstreamFailure({
      requestId,
      tenant: tenant.tenant.slug,
      method,
      path: `/${encodedPath}`,
      elapsedMs,
      status,
      errorCode: errorCode ?? null,
      errorName: error instanceof Error ? error.name : 'unknown',
    });
    return errorResponse(status, code, 'The API request failed', requestId);
  }

  const upstreamContentType = upstream.headers.get('content-type') ?? 'application/json';
  if (!isAllowedContentType(upstreamContentType)) {
    logUpstreamFailure({
      requestId,
      tenant: tenant.tenant.slug,
      method,
      path: `/${encodedPath}`,
      elapsedMs: Date.now() - startedAt,
      status: 502,
      errorCode: 'UNSUPPORTED_CONTENT_TYPE',
      errorName: 'UpstreamContentType',
    });
    return errorResponse(
      502,
      'UPSTREAM_CONTENT_TYPE',
      'The API returned an unsupported content type',
      requestId,
    );
  }

  const responseHeaders = new Headers({
    'cache-control': 'no-store',
    'content-type': upstreamContentType,
    'x-content-type-options': 'nosniff',
  });
  for (const name of ['x-request-id', 'x-trace-id', 'retry-after']) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  if (!responseHeaders.has('x-request-id')) responseHeaders.set('x-request-id', requestId);

  const noBody = method === 'HEAD' || upstream.status === 204 || upstream.status === 304;
  return new NextResponse(noBody ? null : await upstream.text(), {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export {
  proxy as GET,
  proxy as POST,
  proxy as PATCH,
  proxy as PUT,
  proxy as DELETE,
  proxy as HEAD,
};
