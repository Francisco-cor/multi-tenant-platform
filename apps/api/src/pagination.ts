/**
 * Opaque keyset cursors shared by the reference list endpoints.
 *
 * The cursor is `(createdAt, id)` encoded as base64url. It is intentionally
 * opaque: clients must pass it back unchanged, and the server keeps the
 * ordering authoritative (created_at DESC, id DESC).
 */
export interface PageCursor {
  createdAt: number;
  id: string;
}

export function encodePageCursor(cursor: PageCursor): string {
  return Buffer.from(`${cursor.createdAt}|${cursor.id}`).toString('base64url');
}

export function decodePageCursor(raw: string | undefined): PageCursor | null {
  if (!raw) return null;
  try {
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    const separator = decoded.indexOf('|');
    if (separator <= 0) return null;
    const createdAt = Number(decoded.slice(0, separator));
    const id = decoded.slice(separator + 1);
    if (!Number.isFinite(createdAt) || createdAt < 0 || id.length === 0) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

/** True when `row` belongs after `cursor` in `created_at DESC, id DESC` order. */
export function isAfterCursor(
  row: { createdAt: number; id: string },
  cursor: PageCursor,
): boolean {
  if (row.createdAt !== cursor.createdAt) return row.createdAt < cursor.createdAt;
  return row.id < cursor.id;
}
