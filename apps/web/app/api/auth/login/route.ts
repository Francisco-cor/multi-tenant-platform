import { NextResponse } from 'next/server';
import { ApiError, loginWithDevUser, selectTenant } from '@/lib/api';
import { allowDevLogin } from '@/lib/config';
import { isSameOriginRequest, tenantUrl } from '@/lib/request';
import { safeNextPath } from '@/lib/redirect';
import { applySessionCookie } from '@/lib/session';

export const dynamic = 'force-dynamic';

async function loginRedirect(error?: string, next?: string | null): Promise<NextResponse> {
  const url = await tenantUrl('/login');
  if (error) url.searchParams.set('error', error);
  const target = safeNextPath(next);
  if (target) url.searchParams.set('next', target);
  return NextResponse.redirect(url, 303);
}

export async function GET(): Promise<NextResponse> {
  return loginRedirect();
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return loginRedirect('csrf');
  if (!allowDevLogin) return loginRedirect('dev_login_disabled');

  const host = request.headers.get('x-tenant-host');
  const slug = request.headers.get('x-tenant-slug');
  if (!host || !slug) return loginRedirect('tenant_required');

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return loginRedirect('login_failed');
  }
  const next = safeNextPath(String(form.get('next') ?? ''));
  const userId = String(form.get('userId') ?? '').trim();
  if (!userId) return loginRedirect('user_required', next);

  try {
    const { token } = await loginWithDevUser(userId, host);
    // The host is the explicit organization selection for this session.
    await selectTenant(token, slug, host);
    const response = NextResponse.redirect(await tenantUrl(next ?? '/'), 303);
    applySessionCookie(response, token);
    return response;
  } catch (error) {
    const code = error instanceof ApiError && error.status === 403 ? 'not_member' : 'login_failed';
    return loginRedirect(code, next);
  }
}
