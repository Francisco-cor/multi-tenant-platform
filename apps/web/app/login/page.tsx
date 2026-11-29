import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { Alert } from '@/components/feedback';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { SubmitButton } from '@/components/submit-button';
import { getAuthMe } from '@/lib/api';
import { allowDevLogin, appName } from '@/lib/config';
import { getTenantRequest } from '@/lib/context';
import type { MessageKey } from '@/lib/i18n';
import { getLocaleContext } from '@/lib/locale';
import { firstParam, type SearchParams } from '@/lib/page-params';
import { safeNextPath } from '@/lib/redirect';
import { readSessionToken } from '@/lib/session';
import { tenantLabel } from '@/lib/tenant';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getLocaleContext();
  return { title: t('login.title') };
}

const ERROR_KEYS: Record<string, MessageKey> = {
  session_expired: 'login.error.session_expired',
  not_member: 'login.error.not_member',
  dev_login_disabled: 'login.error.dev_login_disabled',
  csrf: 'login.error.csrf',
  tenant_required: 'login.error.tenant_required',
  tenant_invalid: 'login.error.tenant_invalid',
  switch_forbidden: 'login.error.switch_forbidden',
  switch_failed: 'login.error.switch_failed',
  user_required: 'login.error.user_required',
  login_failed: 'login.error.login_failed',
  oidc_unavailable: 'login.error.oidc_unavailable',
  oidc_failed: 'login.error.oidc_failed',
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<ReactNode> {
  const [{ tenant }, { t }] = await Promise.all([getTenantRequest(), getLocaleContext()]);
  const next = safeNextPath(await firstParam(searchParams, 'next'));
  const token = await readSessionToken();
  if (token) {
    const me = await getAuthMe(token).catch(() => null);
    if (me?.organizations.some((organization) => organization.slug === tenant.slug)) {
      redirect(next ?? '/');
    }
  }

  const error = await firstParam(searchParams, 'error');
  const errorKey = error ? ERROR_KEYS[error] : undefined;
  const label = tenantLabel(tenant.slug);
  const nextField = next ? <input type="hidden" name="next" value={next} /> : null;

  return (
    <main id="main" className="auth-page" tabIndex={-1}>
      <div className="auth-card">
        <p className="eyebrow">{appName}</p>
        <h1>{t('login.heading', { tenant: label })}</h1>
        <p className="muted">{t('login.description', { slug: tenant.slug })}</p>

        {error ? (
          <Alert tone="error" title={t('login.errorTitle')}>
            {errorKey ? t(errorKey) : t('login.unexpectedError')}
          </Alert>
        ) : null}

        <a
          className="button"
          href={`/api/auth/oidc/start${next ? `?next=${encodeURIComponent(next)}` : ''}`}
        >
          {t('login.sso')}
        </a>

        {allowDevLogin ? (
          <>
            <div className="divider">{t('login.devDivider')}</div>
            <form action="/api/auth/login" method="post" className="stack-sm">
              {nextField}
              <div className="field">
                <label htmlFor="dev-user">{t('login.devUser')}</label>
                <input
                  id="dev-user"
                  name="userId"
                  required
                  autoComplete="username"
                  list="dev-users"
                  aria-describedby="dev-user-hint"
                  placeholder="user-alice"
                />
                <datalist id="dev-users">
                  <option value="user-alice">Alice Owner (acme owner, contoso manager)</option>
                  <option value="user-acme-only">Acme Operator (acme operator)</option>
                  <option value="user-contoso-only">Contoso Owner (contoso owner)</option>
                </datalist>
                <span id="dev-user-hint" className="field-hint">
                  {t('login.devHint')}
                </span>
              </div>
              <SubmitButton pendingLabel={t('login.pending')}>{t('login.submit')}</SubmitButton>
            </form>
          </>
        ) : (
          <p className="muted small section">{t('login.devDisabled')}</p>
        )}

        <p className="muted small section">{t('login.notYourOrganization')}</p>
        <LocaleSwitcher className="locale-switcher section" />
      </div>
    </main>
  );
}
