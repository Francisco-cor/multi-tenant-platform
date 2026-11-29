'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { createTranslator, type Locale, type Translator } from '@/lib/i18n';

interface LocaleValue {
  locale: Locale;
  t: Translator;
}

const fallback: LocaleValue = { locale: 'en', t: createTranslator('en') };
const LocaleContext = createContext<LocaleValue>(fallback);

/**
 * Exposes the request locale to client components (error boundaries and any
 * future interactive surface) without shipping a second copy of the resolver.
 */
export function LocaleProvider({
  locale,
  children,
}: {
  locale: Locale;
  children: ReactNode;
}): ReactNode {
  const value = useMemo<LocaleValue>(() => ({ locale, t: createTranslator(locale) }), [locale]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleValue {
  return useContext(LocaleContext);
}
