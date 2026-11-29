import { describe, expect, it } from 'vitest';
import { isNavLinkActive } from './nav';

describe('isNavLinkActive', () => {
  it('matches the exact path', () => {
    expect(isNavLinkActive('/orders', '/orders')).toBe(true);
  });

  it('matches child paths', () => {
    expect(isNavLinkActive('/orders/42', '/orders')).toBe(true);
    expect(isNavLinkActive('/orders/42/items', '/orders')).toBe(true);
  });

  it('does not match an unrelated prefix', () => {
    expect(isNavLinkActive('/orders-archive', '/orders')).toBe(false);
  });

  it('treats the root link as exact-match only', () => {
    expect(isNavLinkActive('/', '/')).toBe(true);
    expect(isNavLinkActive('/orders', '/')).toBe(false);
    expect(isNavLinkActive('/orders-archive', '/')).toBe(false);
  });
});
