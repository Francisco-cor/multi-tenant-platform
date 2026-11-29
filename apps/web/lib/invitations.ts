/** Invitation token shape and safe local paths. Pure so tests avoid Next.js. */

export const INVITATION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,200}$/u;

export function isInvitationToken(value: string | null | undefined): value is string {
  return typeof value === 'string' && INVITATION_TOKEN_PATTERN.test(value);
}

export function invitationPath(token: string): string {
  return `/invitations/${encodeURIComponent(token)}`;
}
