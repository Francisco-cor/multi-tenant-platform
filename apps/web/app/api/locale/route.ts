import { NextResponse } from 'next/server';
import { localeCookieName } from '@/lib/config';
import { isLocale } from '@/lib/i18n';
import { localeCookieOptions } from '@/lib/locale';
import { isSameOriginRequest, tenantUrl } from '@/lib/request';
import { safeNextPath } from '@/lib/redirect';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) {
    return NextResponse.redirect(await tenantUrl('/'), 303);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.redirect(await tenantUrl('/'), 303);
  }

  const requested = String(form.get('locale') ?? '')
    .trim()
    .toLowerCase();
  const next = safeNextPath(String(form.get('next') ?? '')) ?? '/';
  const response = NextResponse.redirect(await tenantUrl(next), 303);
  if (isLocale(requested)) response.cookies.set(localeCookieName, requested, localeCookieOptions());
  return response;
}
