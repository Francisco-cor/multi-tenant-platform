'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createTranslator, type Locale } from '@/lib/i18n';

/**
 * Global error replaces the root layout, so the server-resolved locale is not
 * available. Start from English (the canonical catalog) and adopt the previous
 * document language after mount; a brief flash is acceptable on a fatal page.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}): ReactNode {
  const [locale, setLocale] = useState<Locale>('en');

  useEffect(() => {
    if (document.documentElement.lang === 'es') setLocale('es');
  }, []);

  const t = useMemo(() => createTranslator(locale), [locale]);

  return (
    <html lang={locale}>
      <body>
        <main id="main" className="auth-page">
          <div className="auth-card">
            <p className="eyebrow">{t('error.unexpectedEyebrow')}</p>
            <h1>{t('error.unexpectedTitle')}</h1>
            <p className="muted">{t('error.unexpectedBody')}</p>
            {error.digest ? (
              <p className="muted small">
                {t('error.reference')} <span className="mono">{error.digest}</span>
              </p>
            ) : null}
            <button type="button" className="button" onClick={reset}>
              {t('common.retry')}
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
