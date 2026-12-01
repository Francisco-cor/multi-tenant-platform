/**
 * Web-tier security posture.
 *
 * The canonical fail-closed rule is `isProductionLike` in
 * `packages/config/src/index.ts`, which gates the API and the worker. The web
 * app cannot import that package here: `middleware.ts` runs on the edge
 * runtime and `next.config.ts` is evaluated during the build, and
 * `@platform/config` also ships the zod schema used only to parse the server
 * environment. Keep this module dependency-free and in sync with the canonical
 * helper. `lib/config.test.ts` pins the fail-closed cases.
 */

export type SecurityProfile = 'development' | 'staging' | 'production';

export interface SecurityProfileEnv {
  NODE_ENV?: string | undefined;
  SECURITY_PROFILE?: string | undefined;
}

/**
 * Resolves the effective profile: an explicit `SECURITY_PROFILE` wins, then an
 * explicit local `NODE_ENV`. Anything unset or unknown fails closed as
 * `production`, mirroring `deriveSecurityProfile` in `@platform/config`.
 */
export function resolveSecurityProfile(env: SecurityProfileEnv): SecurityProfile {
  const explicit = env.SECURITY_PROFILE?.trim();
  if (explicit === 'development' || explicit === 'staging' || explicit === 'production') {
    return explicit;
  }
  if (env.NODE_ENV === 'development' || env.NODE_ENV === 'test') return 'development';
  if (env.NODE_ENV === 'staging') return 'staging';
  // Unset or unknown NODE_ENV (including a typo): never downgrade security.
  return 'production';
}

/**
 * Only the two explicit local profiles downgrade security. Staging and
 * production are both deployed, exactly like `isProductionLike` in
 * `packages/config`.
 */
export function isProductionLike(profile: string | undefined): boolean {
  return profile !== 'development' && profile !== 'test';
}
