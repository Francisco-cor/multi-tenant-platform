import type { ReactNode } from 'react';
import { headers } from 'next/headers';
import { supportedLocales } from '@/lib/config';
import { localeLabelKey, type Locale } from '@/lib/i18n';
import { getLocaleContext } from '@/lib/locale';
import { safeNextPath } from '@/lib/redirect';

/**
 * Language switch rendered by the server. It posts to the locale route, which
 * validates same-origin form posts and stores the choice in an HttpOnly cookie.
 */
export async function LocaleSwitcher({ className }: { className?: string }): Promise<ReactNode> {
  if (supportedLocales.length < 2) return null;
  const { locale, t } = await getLocaleContext();
  const requestHeaders = await headers();
  const next = safeNextPath(requestHeaders.get('x-pathname')) ?? '/';

  return (
    <form action="/api/locale" method="post" className={className ?? 'locale-switcher'}>
      <input type="hidden" name="next" value={next} />
      <span className="small muted">{t('shell.language')}:</span>
      {supportedLocales.map((candidate: Locale) => (
        <button
          key={candidate}
          type="submit"
          name="locale"
          value={candidate}
          className="button button-link"
          lang={candidate}
          aria-current={candidate === locale ? 'true' : undefined}
        >
          {t(localeLabelKey(candidate))}
        </button>
      ))}
    </form>
  );
}
