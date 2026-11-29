import { describe, expect, it } from 'vitest';
import { buildInvitationUrl } from './invitation-link.js';

describe('buildInvitationUrl', () => {
  it('prefixes the base web origin with the organization subdomain', () => {
    expect(buildInvitationUrl('https://app.example.com', 'acme', 'raw-token_1234567890')).toBe(
      'https://acme.app.example.com/invitations/raw-token_1234567890',
    );
  });

  it('keeps the port of a local development origin', () => {
    expect(buildInvitationUrl('http://app.localhost:4321', 'acme', 'token-abcdefghijklmnop')).toBe(
      'http://acme.app.localhost:4321/invitations/token-abcdefghijklmnop',
    );
  });

  it('does not duplicate a tenant host that is already configured', () => {
    expect(
      buildInvitationUrl('https://acme.example.com/base/', 'acme', 'token-abcdefghijklmnop'),
    ).toBe('https://acme.example.com/base/invitations/token-abcdefghijklmnop');
  });

  it('normalizes the slug and encodes the token', () => {
    expect(buildInvitationUrl('https://app.example.com', ' Acme ', 'a b/c')).toBe(
      'https://acme.app.example.com/invitations/a%20b%2Fc',
    );
  });

  it('rejects an invalid tenant slug instead of building a broken link', () => {
    expect(() => buildInvitationUrl('https://app.example.com', '../evil', 'token')).toThrow(
      'tenant_slug_invalid',
    );
  });
});
