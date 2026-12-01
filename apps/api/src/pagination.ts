import { sql } from '@platform/db';

/**
 * Opaque keyset cursors shared by the reference list endpoints.
 *
 * The cursor is `(createdAt, id)` encoded as base64url. It is intentionally
 * opaque: clients must pass it back unchanged, and the server keeps the
 * ordering authoritative.
 *
 * Persistent stores mint `createdAt` from `created_at::text` so the cursor
 * keeps PostgreSQL's microsecond precision. A JavaScript Date would truncate
 * it, and a truncated boundary makes `(created_at, id) < (...)` skip every row
 * in the cursor's millisecond.
 */
export interface PageCursor {
  createdAt: number | string;
  id: string;
}

export interface DecodedPageCursor {
  /** Timestamp text, or epoch milliseconds for a legacy numeric cursor. */
  createdAt: string;
  id: string;
  /** Epoch milliseconds for in-memory stores; rounded for timestamp text. */
  createdAtMs: number;
  /** True when the cursor used the legacy epoch-millisecond encoding. */
  legacy: boolean;
}

export function encodePageCursor(cursor: PageCursor): string {
  return Buffer.from(`${cursor.createdAt}|${cursor.id}`).toString('base64url');
}

export function decodePageCursor(raw: string | undefined): DecodedPageCursor | null {
  if (!raw) return null;
  try {
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    const separator = decoded.indexOf('|');
    if (separator <= 0) return null;
    const createdAt = decoded.slice(0, separator);
    const id = decoded.slice(separator + 1);
    if (!createdAt || id.length === 0) return null;
    if (/^\d+$/.test(createdAt)) {
      const createdAtMs = Number(createdAt);
      if (!Number.isSafeInteger(createdAtMs) || createdAtMs < 0) return null;
      return { createdAt, id, createdAtMs, legacy: true };
    }
    const createdAtMs = Date.parse(createdAt);
    if (!Number.isFinite(createdAtMs) || createdAtMs < 0) return null;
    return { createdAt, id, createdAtMs, legacy: false };
  } catch {
    return null;
  }
}

/** True when `row` belongs after `cursor` in `created_at DESC, id DESC` order. */
export function isAfterCursor(
  row: { createdAt: number; id: string },
  cursor: DecodedPageCursor,
): boolean {
  if (row.createdAt !== cursor.createdAtMs) return row.createdAt < cursor.createdAtMs;
  return row.id < cursor.id;
}

/**
 * SQL tuple for the keyset boundary. Legacy numeric cursors keep the old
 * millisecond boundary; cursors minted by SQL stores round-trip the exact
 * `timestamptz` text.
 */
export function pageCursorBoundary(cursor: DecodedPageCursor) {
  return cursor.legacy
    ? sql`(to_timestamp(${cursor.createdAtMs} / 1000.0), ${cursor.id}::uuid)`
    : sql`(${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`;
}
