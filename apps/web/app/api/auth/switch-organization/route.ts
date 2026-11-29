import { NextResponse } from 'next/server';
import { ApiError, selectTenant } from '@/lib/api';
import { tenantAllowlist, tenantBaseDomain } from '@/lib/config';
import { isSameOriginRequest, tenantOrigin, tenantUrl } from '@/lib/request';
import { readSessionToken } from '@/lib/session';
import { parseTenantHost } from '@/lib/tenant';

export const dynamic = 'force-dynamic';

function invalidForm(): NextResponse {
  return NextResponse.json(
    { error: { code: 'INVALID_FORM', message: 'Malformed organization switch request' } },
    {
      status: 400,
      headers: {
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    },
  );
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) {
    return NextResponse.redirect(await tenantUrl('/login?error=csrf'), 303);
  }
  const token = await readSessionToken();
  if (!token) return NextResponse.redirect(await tenantUrl('/login'), 303);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return invalidForm();
  }

  const slug = String(form.get('slug') ?? '')
    .trim()
    .toLowerCase();
  const resolved = parseTenantHost(`${slug}.${tenantBaseDomain}`, tenantBaseDomain, {
    allowlist: tenantAllowlist,
  });
  if (!slug || !resolved.ok) {
    return NextResponse.redirect(await tenantUrl('/login?error=tenant_invalid'), 303);
  }

  try {
    await selectTenant(token, resolved.tenant.slug, resolved.tenant.host);
    return NextResponse.redirect(await tenantOrigin(resolved.tenant.slug), 303);
  } catch (error) {
    const code = error instanceof ApiError && error.status === 403 ? 'forbidden' : 'failed';
    return NextResponse.redirect(await tenantUrl(`/login?error=switch_${code}`), 303);
  }
}
