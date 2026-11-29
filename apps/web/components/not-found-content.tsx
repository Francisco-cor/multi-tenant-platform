import type { ReactNode } from 'react';
import type { MessageKey } from '@/lib/i18n';
import { getLocaleContext } from '@/lib/locale';

const REASON_KEYS: Record<string, MessageKey> = {
  missing_tenant: 'notFound.reason.missing_tenant',
  malformed_host: 'notFound.reason.malformed_host',
  reserved_tenant: 'notFound.reason.reserved_tenant',
};

export async function NotFoundContent({
  reason,
}: {
  reason?: string | undefined;
}): Promise<ReactNode> {
  const { t } = await getLocaleContext();
  const reasonKey = reason ? REASON_KEYS[reason] : undefined;
  const detail = reasonKey ? t(reasonKey) : undefined;

  return (
    <main id="main" className="auth-page" tabIndex={-1}>
      <div className="auth-card">
        <p className="eyebrow">{t('notFound.eyebrow')}</p>
        <h1>{detail ? t('notFound.organizationTitle') : t('notFound.pageTitle')}</h1>
        <p className="muted">{detail ?? t('notFound.pageBody')}</p>
        <p className="muted small">{t('notFound.checkAddress')}</p>
        <a className="button button-secondary" href="/">
          {t('notFound.backHome')}
        </a>
      </div>
    </main>
  );
}
