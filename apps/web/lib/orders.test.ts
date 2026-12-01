import { describe, expect, it } from 'vitest';
import {
  decodeOrderTrail,
  nextOrdersHref,
  normalizeOrderCursor,
  previousOrdersHref,
} from './orders';

function trailFrom(href: string | null): string[] {
  if (!href) return [];
  return decodeOrderTrail(
    new URL(href, 'https://acme.example.test').searchParams.get('trail') ?? undefined,
  );
}

describe('order cursor navigation', () => {
  it('keeps an API-shaped cursor and rejects empty or oversized values', () => {
    expect(normalizeOrderCursor('MTc2NDU2fGI3Y2U')).toBe('MTc2NDU2fGI3Y2U');
    expect(normalizeOrderCursor(undefined)).toBeUndefined();
    expect(normalizeOrderCursor('   ')).toBeUndefined();
    expect(normalizeOrderCursor('x'.repeat(513))).toBeUndefined();
  });

  it('builds the next page with the current cursor appended to the trail', () => {
    const href = nextOrdersHref('cursor-3', 'cursor-2', ['cursor-1']);
    expect(href).not.toBeNull();
    const url = new URL(href as string, 'https://acme.example.test');
    expect(url.pathname).toBe('/orders');
    expect(url.searchParams.get('cursor')).toBe('cursor-3');
    expect(trailFrom(href)).toEqual(['cursor-1', 'cursor-2']);
  });

  it('omits the control when the API has no next cursor', () => {
    expect(nextOrdersHref(null, undefined, [])).toBeNull();
    expect(nextOrdersHref(null, 'cursor-2', ['cursor-1'])).toBeNull();
  });

  it('walks back one page at a time and stops at the first page', () => {
    expect(previousOrdersHref(undefined, [])).toBeNull();
    expect(previousOrdersHref('cursor-2', [])).toBe('/orders');

    const page3 = previousOrdersHref('cursor-3', ['cursor-2']);
    expect(new URL(page3 as string, 'https://acme.example.test').searchParams.get('cursor')).toBe(
      'cursor-2',
    );
    expect(trailFrom(page3)).toEqual([]);

    const page4 = previousOrdersHref('cursor-4', ['cursor-2', 'cursor-3']);
    expect(new URL(page4 as string, 'https://acme.example.test').searchParams.get('cursor')).toBe(
      'cursor-3',
    );
    expect(trailFrom(page4)).toEqual(['cursor-2']);
  });

  it('ignores a malformed or foreign trail instead of failing the render', () => {
    expect(decodeOrderTrail(undefined)).toEqual([]);
    expect(decodeOrderTrail('not-base64url')).toEqual([]);
    expect(decodeOrderTrail(Buffer.from('{"cursor":1}', 'utf8').toString('base64url'))).toEqual([]);
    const mixed = Buffer.from(
      JSON.stringify(['valid_cursor', '', 42, 'x'.repeat(513)]),
      'utf8',
    ).toString('base64url');
    expect(decodeOrderTrail(mixed)).toEqual(['valid_cursor']);
  });
});
