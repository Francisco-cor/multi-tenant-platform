'use client';

import { useEffect, type ReactNode } from 'react';
import { useLocale } from '@/components/locale-provider';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}): ReactNode {
  const { t } = useLocale();
  useEffect(() => {
    // Surface the digest in the console without leaking stack traces to the page.
    if (error.digest) console.error('web_error', { digest: error.digest });
  }, [error.digest]);

  const forbidden = /permiso|pertenece|organization|forbidden/iu.test(error.message);
  return (
    <div className="auth-page">
      <div className="auth-card">
        <p className="eyebrow">{t('error.eyebrow')}</p>
        <h1>{forbidden ? t('error.deniedTitle') : t('error.title')}</h1>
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
    </div>
  );
}
