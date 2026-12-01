import type { ReactNode } from 'react';
import { getLocaleContext } from '@/lib/locale';

/**
 * Root fallback painted while the authenticated shell resolves. It cannot show
 * tenant data (the tenant context has not loaded yet), so it only announces that
 * the page is on its way instead of leaving the viewport blank.
 */
export default async function RootLoading(): Promise<ReactNode> {
  const { t } = await getLocaleContext();
  return (
    <main id="main" className="container section" aria-busy="true" aria-live="polite" tabIndex={-1}>
      <span className="muted small">{t('loading.page')}</span>
      <div className="skeleton">
        <div className="skeleton-line short" />
        <div className="skeleton-line wide" />
      </div>
      <div className="grid">
        <div className="skeleton-card" />
        <div className="skeleton-card" />
        <div className="skeleton-card" />
        <div className="skeleton-card" />
      </div>
    </main>
  );
}
