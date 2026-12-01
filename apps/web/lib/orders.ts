/**
 * Cursor navigation for the orders list.
 *
 * The API returns an opaque `nextCursor`; there is no reverse cursor. The page
 * therefore keeps the cursors it has already visited in the `trail` query
 * parameter (base64url JSON) so "previous" can rebuild the exact prior page
 * without guessing from timestamps.
 */

export const ORDERS_PAGE_SIZE = 25;
export const DASHBOARD_ORDERS_LIMIT = 5;

/** API contract: `cursor` is 1–512 opaque characters. */
const MAX_CURSOR_LENGTH = 512;
const MAX_TRAIL_DEPTH = 50;

export function normalizeOrderCursor(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cursor = value.trim();
  if (cursor.length === 0 || cursor.length > MAX_CURSOR_LENGTH) return undefined;
  return cursor;
}

function encodeOrderTrail(cursors: readonly string[]): string {
  const bounded = cursors.slice(-MAX_TRAIL_DEPTH);
  return Buffer.from(JSON.stringify(bounded), 'utf8').toString('base64url');
}

/** Reads the visited-cursor trail; malformed or oversized values are ignored. */
export function decodeOrderTrail(value: string | undefined): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((cursor: unknown) => (typeof cursor === 'string' ? normalizeOrderCursor(cursor) : null))
      .filter((cursor): cursor is string => cursor !== null && cursor !== undefined)
      .slice(-MAX_TRAIL_DEPTH);
  } catch {
    return [];
  }
}

function ordersHref(cursor: string | undefined, trail: readonly string[]): string {
  const params = new URLSearchParams();
  if (cursor) params.set('cursor', cursor);
  if (trail.length > 0) params.set('trail', encodeOrderTrail(trail));
  const query = params.toString();
  return query ? `/orders?${query}` : '/orders';
}

export function nextOrdersHref(
  nextCursor: string | null,
  currentCursor: string | undefined,
  trail: readonly string[],
): string | null {
  if (!nextCursor) return null;
  return ordersHref(nextCursor, currentCursor ? [...trail, currentCursor] : trail);
}

export function previousOrdersHref(
  currentCursor: string | undefined,
  trail: readonly string[],
): string | null {
  if (!currentCursor) return null;
  if (trail.length === 0) return ordersHref(undefined, []);
  return ordersHref(trail[trail.length - 1], trail.slice(0, -1));
}
