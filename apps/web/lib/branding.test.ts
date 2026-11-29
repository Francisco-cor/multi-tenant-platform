import { describe, expect, it } from 'vitest';
import { brandInitials, documentTitle, documentTitleTemplate } from './branding';

describe('branding helpers', () => {
  it('derives up to two initials from the product name', () => {
    expect(brandInitials('Acme Platform')).toBe('AP');
    expect(brandInitials('Platform')).toBe('P');
    expect(brandInitials('  multi tenant saas  ')).toBe('MT');
    expect(brandInitials('')).toBe('AP');
  });

  it('builds tenant-aware document titles', () => {
    expect(documentTitle('Platform', 'Acme')).toBe('Acme · Platform');
    expect(documentTitle('Platform', null)).toBe('Platform');
    expect(documentTitleTemplate('Platform', 'Acme')).toBe('%s · Acme · Platform');
    expect(documentTitleTemplate('Platform', null)).toBe('%s · Platform');
  });
});
