/** Server-only configuration. Never import from a client component. */

import { ALL_LOCALES, FALLBACK_LOCALE, isLocale, type Locale } from './i18n';

export const tenantBaseDomain = (process.env.TENANT_BASE_DOMAIN ?? 'app.localhost')
  .trim()
  .toLowerCase()
  .replace(/^\.+|\.+$/gu, '');

export const apiBaseUrl = (
  process.env.API_INTERNAL_URL ??
  process.env.API_PUBLIC_URL ??
  'http://127.0.0.1:4000'
).replace(/\/+$/u, '');

export const allowDevLogin =
  process.env.ALLOW_DEV_LOGIN === '1' && process.env.NODE_ENV !== 'production';

export const isProduction = process.env.NODE_ENV === 'production';

/** Optional comma-separated tenant directory for edge validation (acme,contoso). */
export const tenantAllowlist =
  process.env.TENANT_ALLOWLIST?.split(',')
    .map((slug) => slug.trim().toLowerCase())
    .filter(Boolean) ?? null;

/**
 * Share the session across tenant subdomains so switching hosts does not force a
 * second login. Tenant isolation is still enforced by the API (Host + membership
 * + selected organization), not by cookie visibility. Override in production
 * when the web origin is a single host.
 */
export const sessionCookieDomain = (() => {
  const explicit = process.env.SESSION_COOKIE_DOMAIN?.trim();
  if (explicit) return explicit;
  if (!isProduction) return `.${tenantBaseDomain}`;
  return undefined;
})();

export const sessionCookieName = 'platform_web_session';
export const oidcStateCookieName = 'platform_web_oidc_state';

export const maxUploadBytes = 10 * 1024 * 1024;

/** Product name shown in the shell, login and metadata. */
export const appName = (process.env.APP_NAME ?? 'Platform').trim() || 'Platform';

/** Support contact rendered in error/empty states when configured. */
export const supportEmail = process.env.SUPPORT_EMAIL?.trim() || null;

/**
 * UI locales. The catalog lives in `lib/i18n.ts`; an unknown or empty
 * configuration falls back to every compiled locale so a typo never locks the
 * interface to a language without messages.
 */
const configuredLocales = (process.env.SUPPORTED_LOCALES ?? '')
  .split(',')
  .map((locale) => locale.trim().toLowerCase())
  .filter(isLocale);
const uniqueLocales = Array.from(new Set(configuredLocales));

export const supportedLocales: readonly Locale[] =
  uniqueLocales.length > 0 ? uniqueLocales : ALL_LOCALES;

const requestedDefaultLocale = process.env.DEFAULT_LOCALE?.trim().toLowerCase();
export const defaultLocale: Locale =
  requestedDefaultLocale &&
  isLocale(requestedDefaultLocale) &&
  supportedLocales.includes(requestedDefaultLocale)
    ? requestedDefaultLocale
    : supportedLocales.includes(FALLBACK_LOCALE)
      ? FALLBACK_LOCALE
      : (supportedLocales[0] ?? FALLBACK_LOCALE);

export const localeCookieName = 'platform_locale';

/** Same-tab return path carried across the OIDC redirect. */
export const returnToCookieName = 'platform_web_return_to';

/**
 * Shared secret used by middleware to sign the tenant headers that the BFF
 * forwards upstream. In production it must be set; in local development a
 * well-known fallback keeps the single-origin flow working.
 */
export const internalTenantSecret =
  process.env.INTERNAL_TENANT_SECRET?.trim() ||
  (isProduction ? undefined : 'local-development-tenant-proof');
