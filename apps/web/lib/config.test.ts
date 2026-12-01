import { describe, expect, it } from 'vitest';
import { DEV_TENANT_PROOF_SECRET, resolvePosture } from './config';
import type { SecurityProfile } from './posture';

/** Properties that must be identical for every deployed profile. */
const deployed = {
  isProduction: true,
  allowDevLogin: false,
  sessionCookieDomain: undefined,
  internalTenantSecret: undefined,
} as const;

function expectDeployed(
  env: Parameters<typeof resolvePosture>[0],
  profile: SecurityProfile = 'production',
): void {
  expect(resolvePosture(env)).toMatchObject({ ...deployed, profile });
}

describe('resolvePosture', () => {
  it('fails closed when NODE_ENV is unset', () => {
    expectDeployed({ TENANT_BASE_DOMAIN: 'example.com', ALLOW_DEV_LOGIN: '1' });
  });

  it('fails closed for an explicit production profile', () => {
    expectDeployed({
      NODE_ENV: 'production',
      TENANT_BASE_DOMAIN: 'example.com',
      ALLOW_DEV_LOGIN: '1',
    });
  });

  it('treats staging as production-like', () => {
    expectDeployed(
      {
        NODE_ENV: 'staging',
        ALLOW_DEV_LOGIN: '1',
        TENANT_BASE_DOMAIN: 'example.com',
      },
      'staging',
    );
  });

  it('treats a misspelled NODE_ENV as deployed', () => {
    expectDeployed({
      NODE_ENV: 'prodution',
      ALLOW_DEV_LOGIN: '1',
      TENANT_BASE_DOMAIN: 'example.com',
    });
  });

  it('keeps the local development defaults when the profile is explicit', () => {
    expect(
      resolvePosture({
        NODE_ENV: 'development',
        TENANT_BASE_DOMAIN: 'Example.COM.',
        ALLOW_DEV_LOGIN: '1',
      }),
    ).toEqual({
      profile: 'development',
      isProduction: false,
      tenantBaseDomain: 'example.com',
      allowDevLogin: true,
      sessionCookieDomain: '.example.com',
      internalTenantSecret: DEV_TENANT_PROOF_SECRET,
    });
  });

  it('does not enable dev login unless ALLOW_DEV_LOGIN=1', () => {
    expect(resolvePosture({ NODE_ENV: 'development', ALLOW_DEV_LOGIN: '0' }).allowDevLogin).toBe(
      false,
    );
    expect(resolvePosture({ NODE_ENV: 'test' }).allowDevLogin).toBe(false);
  });

  it('never falls back to the published tenant-proof secret when deployed', () => {
    for (const NODE_ENV of ['production', 'staging', 'prodution', undefined]) {
      const posture = resolvePosture({ NODE_ENV });
      expect(posture.internalTenantSecret).toBeUndefined();
      expect(posture.internalTenantSecret).not.toBe(DEV_TENANT_PROOF_SECRET);
    }
  });

  it('uses an explicitly configured tenant-proof secret in every profile', () => {
    expect(
      resolvePosture({ NODE_ENV: 'production', INTERNAL_TENANT_SECRET: '  s3cret  ' })
        .internalTenantSecret,
    ).toBe('s3cret');
    expect(
      resolvePosture({ NODE_ENV: 'development', INTERNAL_TENANT_SECRET: 's3cret' })
        .internalTenantSecret,
    ).toBe('s3cret');
  });

  it('does not sign with a blank secret in a deployed profile', () => {
    expect(
      resolvePosture({ NODE_ENV: 'production', INTERNAL_TENANT_SECRET: '   ' })
        .internalTenantSecret,
    ).toBeUndefined();
  });

  it('accepts an explicit SECURITY_PROFILE override over NODE_ENV', () => {
    expect(
      resolvePosture({
        NODE_ENV: 'production',
        SECURITY_PROFILE: 'development',
        ALLOW_DEV_LOGIN: '1',
      }).isProduction,
    ).toBe(false);
    expect(
      resolvePosture({ NODE_ENV: 'development', SECURITY_PROFILE: 'production' }).isProduction,
    ).toBe(true);
  });

  it('fails closed on an unknown SECURITY_PROFILE', () => {
    expectDeployed({ SECURITY_PROFILE: 'prod', ALLOW_DEV_LOGIN: '1' });
  });

  it('only sets a wildcard cookie domain outside deployed profiles', () => {
    expect(
      resolvePosture({ TENANT_BASE_DOMAIN: 'example.com' }).sessionCookieDomain,
    ).toBeUndefined();
    expect(
      resolvePosture({ NODE_ENV: 'development', TENANT_BASE_DOMAIN: 'example.com' })
        .sessionCookieDomain,
    ).toBe('.example.com');
  });

  it('honours an explicit SESSION_COOKIE_DOMAIN in deployed profiles', () => {
    expect(
      resolvePosture({
        NODE_ENV: 'production',
        TENANT_BASE_DOMAIN: 'example.com',
        SESSION_COOKIE_DOMAIN: 'app.example.com',
      }).sessionCookieDomain,
    ).toBe('app.example.com');
  });
});
