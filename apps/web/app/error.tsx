'use client';

import { useEffect, type ReactNode } from 'react';
import { useLocale } from '@/components/locale-provider';

/**
 * Root error boundary. The `(app)` layout resolves tenant context, so a 403
 * thrown there is caught here (a segment error.tsx does not wrap its layout).
 */
export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}): ReactNode {
  const { t } = useLocale();
  useEffect(() => {
    if (error.digest) console.error('web_error', { digest: error.digest });
  }, [error.digest]);

  const forbidden = /permiso|pertenece|organizaci[oó]n|forbidden|403/iu.test(
    `${error.message} ${error.digest ?? ''}`,
  );

  return (
    <main id="main" className="auth-page" tabIndex={-1}>
      <div className="auth-card">
        <p className="eyebrow">{forbidden ? t('error.forbiddenEyebrow') : t('error.eyebrow')}</p>
        <h1>{forbidden ? t('error.forbiddenTitle') : t('error.title')}</h1>
        <p className="muted">{forbidden ? t('error.forbiddenBody') : t('error.body')}</p>
        {error.digest ? (
          <p className="muted small">
            {t('error.reference')} <span className="mono">{error.digest}</span>
          </p>
        ) : null}
        <div className="row-actions">
          <button type="button" className="button" onClick={reset}>
            {t('common.retry')}
          </button>
          <a className="button button-secondary" href="/">
            {t('common.backHome')}
          </a>
        </div>
      </div>
    </main>
  );
}
