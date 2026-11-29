import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { defaultLocale, isProduction, localeCookieName, supportedLocales } from './config';
import { createTranslator, resolveLocale, type Locale, type Translator } from './i18n';
import { buildCookieOptions, type SessionCookieOptions } from './session-cookie';

const LOCALE_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export interface RequestLocale {
  locale: Locale;
  t: Translator;
}

/**
 * Resolves the request locale once per render: explicit cookie first, then the
 * browser's Accept-Language, then the configured default.
 */
export const getLocaleContext = cache(async (): Promise<RequestLocale> => {
  const [jar, requestHeaders] = await Promise.all([cookies(), headers()]);
  const locale = resolveLocale({
    cookie: jar.get(localeCookieName)?.value ?? null,
    acceptLanguage: requestHeaders.get('accept-language'),
    supported: supportedLocales,
    fallback: defaultLocale,
  });
  return { locale, t: createTranslator(locale) };
});

export function localeCookieOptions(): SessionCookieOptions {
  return buildCookieOptions({ production: isProduction }, LOCALE_COOKIE_MAX_AGE_SECONDS);
}
