import { describe, expect, it } from 'vitest';
import { isSameOrigin, type SameOriginInput } from './same-origin';

const base: SameOriginInput = {
  origin: 'https://acme.example.com',
  secFetchSite: null,
  host: 'acme.example.com',
  trustProxy: false,
  baseDomain: 'example.com',
  allowlist: null,
};

function check(overrides: Partial<SameOriginInput> = {}): boolean {
  return isSameOrigin({ ...base, ...overrides });
}

describe('isSameOrigin', () => {
  it('accepts a full scheme/host/port match', () => {
    expect(check()).toBe(true);
  });

  it('rejects a scheme mismatch', () => {
    expect(check({ origin: 'http://acme.example.com' })).toBe(false);
  });

  it('rejects a different port', () => {
    expect(check({ host: 'acme.example.com:8443' })).toBe(false);
  });

  it('accepts a matching explicit port', () => {
    expect(
      check({
        origin: 'https://acme.example.com:8443',
        host: 'acme.example.com:8443',
      }),
    ).toBe(true);
  });

  it('normalizes default ports', () => {
    expect(check({ host: 'acme.example.com:443' })).toBe(true);
  });

  it('accepts Sec-Fetch-Site: same-origin without an Origin header', () => {
    expect(check({ origin: null, secFetchSite: ' SAME-ORIGIN ' })).toBe(true);
  });

  it('does not treat same-site as same-origin', () => {
    expect(check({ origin: null, secFetchSite: 'same-site' })).toBe(false);
  });

  it('requires an Origin header when Sec-Fetch-Site is absent', () => {
    expect(check({ origin: null })).toBe(false);
  });

  it('rejects malformed origins', () => {
    expect(check({ origin: 'not a url' })).toBe(false);
  });

  it('rejects hosts outside the configured base domain', () => {
    expect(
      check({ origin: 'https://evil.example.net', host: 'evil.example.net' }),
    ).toBe(false);
  });

  it('enforces the tenant allowlist', () => {
    expect(check({ allowlist: ['contoso'] })).toBe(false);
    expect(check({ allowlist: ['acme', 'contoso'] })).toBe(true);
  });

  it('ignores forwarded headers unless TRUST_PROXY is enabled', () => {
    expect(
      check({
        host: 'acme.example.com',
        forwardedHost: 'evil.example.com',
        origin: 'https://evil.example.com',
        trustProxy: false,
      }),
    ).toBe(false);
  });

  it('uses the forwarded host and proto when TRUST_PROXY is enabled', () => {
    expect(
      check({
        host: '127.0.0.1:3000',
        forwardedHost: 'acme.example.com',
        forwardedProto: 'https',
        trustProxy: true,
      }),
    ).toBe(true);
  });

  it('ignores the forwarded proto unless TRUST_PROXY is enabled', () => {
    expect(
      check({
        origin: 'http://acme.example.com',
        forwardedProto: 'http',
        trustProxy: false,
      }),
    ).toBe(false);
  });

  it('uses http for localhost tenant hosts', () => {
    expect(
      check({
        origin: 'http://acme.app.localhost:3000',
        host: 'acme.app.localhost:3000',
        baseDomain: 'app.localhost',
      }),
    ).toBe(true);
  });
});
