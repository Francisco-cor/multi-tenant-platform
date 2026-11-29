import type { ReactNode } from 'react';
import { getLocaleContext } from '@/lib/locale';

export default async function AppLoading(): Promise<ReactNode> {
  const { t } = await getLocaleContext();
  return (
    <div className="stack" aria-busy="true" aria-live="polite">
      <span className="muted small">{t('loading.context')}</span>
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
    </div>
  );
}
