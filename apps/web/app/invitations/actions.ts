'use server';

import { redirect } from 'next/navigation';
import { ApiError, acceptInvitation } from '@/lib/api';
import { getTenantRequest } from '@/lib/context';
import { invitationPath, isInvitationToken } from '@/lib/invitations';
import { readSessionToken } from '@/lib/session';

/**
 * Consumes the invitation on the current tenant host. The token travels in the
 * form body (never in a query string) and the API re-checks the signed-in email
 * before creating the membership.
 */
export async function acceptInvitationAction(formData: FormData): Promise<never> {
  const { host } = await getTenantRequest();
  const rawToken = String(formData.get('token') ?? '').trim();
  const path = invitationPath(rawToken);
  if (!isInvitationToken(rawToken)) redirect(`${path}?error=invalid`);

  const token = await readSessionToken();
  if (!token) redirect(`/login?next=${encodeURIComponent(path)}`);

  try {
    await acceptInvitation(token, host, rawToken);
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 401) {
        redirect(`/login?next=${encodeURIComponent(path)}&error=session_expired`);
      }
      const code =
        error.code === 'INVITATION_EMAIL_MISMATCH'
          ? 'email_mismatch'
          : error.status === 400
            ? 'invalid'
            : error.status === 403
              ? 'verified_required'
              : error.status === 503
                ? 'unavailable'
                : 'failed';
      redirect(`${path}?error=${code}`);
    }
    throw error;
  }

  redirect(`${path}?ok=accepted`);
}
