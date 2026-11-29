import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Alert } from '@/components/feedback';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { SubmitButton } from '@/components/submit-button';
import { ApiError, getAuthMe } from '@/lib/api';
import { allowDevLogin, appName } from '@/lib/config';
import { getTenantRequest } from '@/lib/context';
import type { AuthMe } from '@/lib/types';
import type { MessageKey } from '@/lib/i18n';
import { invitationPath, isInvitationToken } from '@/lib/invitations';
import { getLocaleContext } from '@/lib/locale';
import { firstParam, type SearchParams } from '@/lib/page-params';
import { readSessionToken } from '@/lib/session';
import { tenantLabel } from '@/lib/tenant';
import { acceptInvitationAction } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getLocaleContext();
  return { title: t('invitations.title') };
}

const ERROR_KEYS: Record<string, MessageKey> = {
  invalid: 'invitations.error.invalid',
  email_mismatch: 'invitations.error.email_mismatch',
  verified_required: 'invitations.error.verified_required',
  unavailable: 'invitations.error.unavailable',
  failed: 'invitations.error.failed',
  session_expired: 'login.error.session_expired',
};

export default async function InvitationPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: SearchParams;
}): Promise<ReactNode> {
  const [{ token }, { tenant }, { t }] = await Promise.all([
    params,
    getTenantRequest(),
    getLocaleContext(),
  ]);
  const error = await firstParam(searchParams, 'error');
  const ok = await firstParam(searchParams, 'ok');
  const tokenValid = isInvitationToken(token);
  const label = tenantLabel(tenant.slug);
  const path = invitationPath(token);
  const errorKey = error ? ERROR_KEYS[error] : undefined;

  let me: AuthMe | null = null;
  let apiUnavailable = false;
  if (tokenValid) {
    const sessionToken = await readSessionToken();
    if (sessionToken) {
      try {
        me = await getAuthMe(sessionToken);
      } catch (caught) {
        if (!(caught instanceof ApiError) || caught.status >= 500) {
          if (caught instanceof ApiError) apiUnavailable = true;
          else throw caught;
        }
        // 401 means the local cookie is stale: render the sign-in card.
      }
    }
  }

  const alreadyMember = me?.organizations.some((organization) => organization.slug === tenant.slug);
  const accepted = tokenValid && (ok === 'accepted' || alreadyMember === true);

  return (
    <main id="main" className="auth-page" tabIndex={-1}>
      <div className="auth-card">
        <p className="eyebrow">{appName}</p>

        {!tokenValid ? (
          <>
            <h1>{t('invitations.errorTitle')}</h1>
            <Alert tone="error">{t('invitations.error.invalid')}</Alert>
          </>
        ) : apiUnavailable ? (
          <>
            <h1>{t('invitations.errorTitle')}</h1>
            <Alert tone="error">{t('invitations.error.unavailable')}</Alert>
          </>
        ) : accepted ? (
          <>
            <h1>{t('invitations.acceptedTitle')}</h1>
            <p className="muted">{t('invitations.acceptedBody', { tenant: label })}</p>
            <a className="button" href="/">
              {t('invitations.openDashboard')}
            </a>
          </>
        ) : (
          <>
            <h1>{t('invitations.heading', { tenant: label })}</h1>
            <p className="muted">
              <span className="mono">{tenant.slug}</span>
            </p>

            {error ? (
              <Alert tone="error" title={t('invitations.errorTitle')}>
                {errorKey ? t(errorKey) : t('invitations.error.failed')}
              </Alert>
            ) : null}

            {me ? (
              <>
                <p className="muted small">
                  {t('invitations.signedInAs', { email: me.user.email })}
                </p>
                <p className="muted">{t('invitations.description')}</p>
                <form action={acceptInvitationAction} className="stack-sm">
                  <input type="hidden" name="token" value={token} />
                  <SubmitButton pendingLabel={t('invitations.accepting')}>
                    {t('invitations.accept')}
                  </SubmitButton>
                </form>
                <div className="row-actions section">
                  <span className="muted small">{t('invitations.wrongAccount')}</span>
                  <form action={`/api/auth/logout?next=${encodeURIComponent(path)}`} method="post">
                    <button type="submit" className="button button-link">
                      {t('shell.logout')}
                    </button>
                  </form>
                </div>
                <p className="muted small section">{t('invitations.securityNote')}</p>
              </>
            ) : (
              <>
                <p className="muted">{t('invitations.signInRequired')}</p>
                <a
                  className="button"
                  href={`/api/auth/oidc/start?next=${encodeURIComponent(path)}`}
                >
                  {t('login.sso')}
                </a>
                {allowDevLogin ? (
                  <>
                    <div className="divider">{t('login.devDivider')}</div>
                    <form action="/api/auth/login" method="post" className="stack-sm">
                      <input type="hidden" name="next" value={path} />
                      <div className="field">
                        <label htmlFor="invitation-dev-user">{t('login.devUser')}</label>
                        <input
                          id="invitation-dev-user"
                          name="userId"
                          required
                          autoComplete="username"
                          placeholder="user-alice"
                        />
                      </div>
                      <SubmitButton pendingLabel={t('login.pending')}>
                        {t('invitations.devSignIn')}
                      </SubmitButton>
                    </form>
                  </>
                ) : null}
              </>
            )}
          </>
        )}

        <LocaleSwitcher className="locale-switcher section" />
      </div>
    </main>
  );
}
