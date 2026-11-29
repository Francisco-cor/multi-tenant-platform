import { describe, expect, it } from 'vitest';
import { safeNextPath } from './redirect';

describe('safeNextPath', () => {
  it('accepts same-origin absolute paths', () => {
    expect(safeNextPath('/invitations/token-123')).toBe('/invitations/token-123');
    expect(safeNextPath('/orders?page=2#top')).toBe('/orders?page=2#top');
  });

  it('rejects absolute and protocol-relative URLs', () => {
    expect(safeNextPath('https://evil.example')).toBeNull();
    expect(safeNextPath('//evil.example/path')).toBeNull();
    expect(safeNextPath('/\\evil.example')).toBeNull();
    expect(safeNextPath('\\\\evil.example')).toBeNull();
  });

  it('rejects header injection and oversized values', () => {
    expect(safeNextPath('/ok\r\nLocation: https://evil.example')).toBeNull();
    expect(safeNextPath(`/${'a'.repeat(2048)}`)).toBeNull();
    expect(safeNextPath('')).toBeNull();
    expect(safeNextPath(null)).toBeNull();
  });

  it('rejects values that do not start with a slash', () => {
    expect(safeNextPath('javascript:alert(1)')).toBeNull();
    expect(safeNextPath('login')).toBeNull();
  });
});
