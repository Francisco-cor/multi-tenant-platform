/** Server-only configuration. Never import from a client component. */

import { ALL_LOCALES, FALLBACK_LOCALE, isLocale, type Locale } from './i18n';
import { isProductionLike, resolveSecurityProfile, type SecurityProfile } from './posture';

export interface PostureEnv {
  NODE_ENV?: string | undefined;
  SECURITY_PROFILE?: string | undefined;
  ALLOW_DEV_LOGIN?: string | undefined;
  INTERNAL_TENANT_SECRET?: string | undefined;
  SESSION_COOKIE_DOMAIN?: string | undefined;
  TENANT_BASE_DOMAIN?: string | undefined;
}

export interface WebPosture {
  profile: SecurityProfile;
  /** True for staging and production; only explicit local profiles downgrade. */
  isProduction: boolean;
  tenantBaseDomain: string;
  allowDevLogin: boolean;
  sessionCookieDomain: string | undefined;
  internalTenantSecret: string | undefined;
}

/** Accepted only by explicit local profiles; never used by a deployed one. */
export const DEV_TENANT_PROOF_SECRET = 'local-development-tenant-proof';

function normalizeTenantBaseDomain(value: string | undefined): string {
  return (value ?? 'app.localhost')
    .trim()
    .toLowerCase()
    .replace(/^\.+|\.+$/gu, '');
}

/**
 * Pure resolution of the web tier's security posture from an environment map.
 *
 * Mirrors the API/worker rule (`SECURITY_PROFILE ?? NODE_ENV`, where only
 * `development`/`test` downgrade). A deployed profile never falls back to the
 * repository-published development proof secret: without
 * `INTERNAL_TENANT_SECRET` it is `undefined`, middleware refuses to sign and the
 * BFF answers `503 TENANT_PROOF_UNCONFIGURED`. This is deliberately not a
 * module-load throw: `next build` runs with `NODE_ENV=production` and no
 * secret, so throwing would break the build instead of refusing to sign at
 * request time.
 */
export function resolvePosture(env: PostureEnv): WebPosture {
  const profile = resolveSecurityProfile(env);
  const isProduction = isProductionLike(profile);
  const tenantBaseDomain = normalizeTenantBaseDomain(env.TENANT_BASE_DOMAIN);
  const explicitDomain = env.SESSION_COOKIE_DOMAIN?.trim();
  const secret = env.INTERNAL_TENANT_SECRET?.trim();
  return {
    profile,
    isProduction,
    tenantBaseDomain,
    allowDevLogin: !isProduction && env.ALLOW_DEV_LOGIN === '1',
    // Deployed: host-only cookie unless the deployment opts into a domain.
    sessionCookieDomain: explicitDomain || (isProduction ? undefined : `.${tenantBaseDomain}`),
    internalTenantSecret: secret || (isProduction ? undefined : DEV_TENANT_PROOF_SECRET),
  };
}

const posture = resolvePosture(process.env);

export const tenantBaseDomain = posture.tenantBaseDomain;

export const apiBaseUrl = (
  process.env.API_INTERNAL_URL ??
  process.env.API_PUBLIC_URL ??
  'http://127.0.0.1:4000'
).replace(/\/+$/u, '');

export const allowDevLogin = posture.allowDevLogin;

export const isProduction = posture.isProduction;

/** Optional comma-separated tenant directory for edge validation (acme,contoso). */
export const tenantAllowlist =
  process.env.TENANT_ALLOWLIST?.split(',')
    .map((slug) => slug.trim().toLowerCase())
    .filter(Boolean) ?? null;

/**
 * Share the session across tenant subdomains so switching hosts does not force a
 * second login. Tenant isolation is still enforced by the API (Host + membership
 * + selected organization), not by cookie visibility. Deployed profiles get a
 * host-only cookie unless SESSION_COOKIE_DOMAIN explicitly opts into a domain.
 */
export const sessionCookieDomain = posture.sessionCookieDomain;

export const sessionCookieName = 'platform_web_session';
export const oidcStateCookieName = 'platform_web_oidc_state';

export const maxUploadBytes = 10 * 1024 * 1024;

/** Body ceiling: the file ceiling plus room for multipart boundaries and headers. */
export const maxUploadBodyBytes = maxUploadBytes + 64 * 1024;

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
 * forwards upstream. Deployed profiles require it and refuse to sign without
 * it; only an explicit local profile gets the well-known development fallback.
 */
export const internalTenantSecret = posture.internalTenantSecret;
