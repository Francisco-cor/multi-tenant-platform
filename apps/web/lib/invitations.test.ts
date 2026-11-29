import { describe, expect, it } from 'vitest';
import { invitationPath, isInvitationToken } from './invitations';

describe('invitation helpers', () => {
  it('accepts base64url tokens of the generated length', () => {
    expect(isInvitationToken('a'.repeat(43))).toBe(true);
    expect(isInvitationToken('AbC_123-'.repeat(6))).toBe(true);
  });

  it('rejects short, empty and path-like tokens', () => {
    expect(isInvitationToken('short')).toBe(false);
    expect(isInvitationToken('')).toBe(false);
    expect(isInvitationToken('../etc/passwd')).toBe(false);
    expect(isInvitationToken('a'.repeat(201))).toBe(false);
  });

  it('builds an encoded local path', () => {
    expect(invitationPath('abc_DEF-123')).toBe('/invitations/abc_DEF-123');
    expect(invitationPath('a b')).toBe('/invitations/a%20b');
  });
});
