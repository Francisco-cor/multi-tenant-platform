import { describe, expect, it } from 'vitest';
import {
  ALL_LOCALES,
  createTranslator,
  interpolate,
  isLocale,
  localeLabelKey,
  preferredLanguages,
  resolveLocale,
} from './i18n';

describe('UI message catalog', () => {
  it('declares every message for every compiled locale', () => {
    const english = createTranslator('en');
    const spanish = createTranslator('es');
    const keys = [
      'shell.skipToContent',
      'shell.nav.members',
      'shell.footer',
      'login.heading',
      'login.error.oidc_failed',
      'invitations.accept',
      'invitations.error.invalid',
      'notFound.reason.missing_tenant',
      'status.pending_payment',
      'dashboard.title',
      'branches.error.conflict',
      'orders.idempotencyNote',
      'orders.pageCount',
      'orders.pagination',
      'orders.previous',
      'orders.next',
      'dashboard.latestShown',
      'loading.page',
      'inventory.reserveNote',
      'files.error.file_too_large',
      'files.error.malformed',
      'members.error.invalid_email',
      'error.forbiddenTitle',
    ] as const;
    for (const key of keys) {
      expect(english(key)).not.toBe(key);
      expect(spanish(key)).not.toBe(key);
    }
    for (const locale of ALL_LOCALES) {
      expect(localeLabelKey(locale)).toMatch(/^shell\.language\./u);
    }
  });

  it('falls back to English for a catalog miss and keeps unknown placeholders', () => {
    const translate = createTranslator('es');
    expect(translate('shell.footer', { host: 'acme.test', organization: 'Acme' })).toBe(
      'acme.test · Acme · Los permisos se verifican en la API en cada solicitud.',
    );
    expect(interpolate('Hello {name}', { other: 'x' })).toBe('Hello {name}');
    expect(interpolate('Hello {name}', { name: 'Ada' })).toBe('Hello Ada');
    expect(interpolate('Maximum {max}.', { max: '10 MB' })).toBe('Maximum 10 MB.');
  });

  it('recognises only compiled locale identifiers', () => {
    expect(isLocale('en')).toBe(true);
    expect(isLocale('es')).toBe(true);
    expect(isLocale('fr')).toBe(false);
    expect(isLocale(null)).toBe(false);
  });
});

describe('locale resolution', () => {
  it('orders Accept-Language tags by q-value', () => {
    expect(preferredLanguages('en-US,en;q=0.9,es-MX;q=0.8')).toEqual(['en', 'en', 'es']);
    expect(preferredLanguages('fr;q=1, es;q=0.7, en;q=0.5')).toEqual(['fr', 'es', 'en']);
    expect(preferredLanguages(null)).toEqual([]);
  });

  it('prefers the explicit cookie over the browser header', () => {
    expect(
      resolveLocale({
        cookie: 'es',
        acceptLanguage: 'en-US,en;q=0.9',
        supported: ['en', 'es'],
        fallback: 'en',
      }),
    ).toBe('es');
  });

  it('uses the browser language when the cookie is missing or unsupported', () => {
    expect(
      resolveLocale({
        cookie: 'fr',
        acceptLanguage: 'es-MX,es;q=0.9',
        supported: ['en', 'es'],
        fallback: 'en',
      }),
    ).toBe('es');
  });

  it('falls back to the configured default', () => {
    expect(
      resolveLocale({
        cookie: null,
        acceptLanguage: 'fr-FR',
        supported: ['en', 'es'],
        fallback: 'es',
      }),
    ).toBe('es');
  });
});
