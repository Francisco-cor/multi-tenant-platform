import { redirect } from 'next/navigation';
import { ApiError } from './api';

/**
 * Outcome of a page-level data load. Pages render their existing empty or
 * permission state for `forbidden`; anything thrown propagates to error.tsx.
 */
export type PageData<T> = { status: 'ok'; data: T } | { status: 'forbidden' };

/** Permission-denied outcome for a page whose own permission check already failed. */
export const PAGE_DATA_FORBIDDEN: PageData<never> = { status: 'forbidden' };

/**
 * Shared failure policy for data fetched by a server-rendered page:
 * - 401: the session expired, so redirect to the login page;
 * - 403: the page's permission-denied state, not an empty list;
 * - anything else (5xx, 429, timeout): throw so the segment error boundary
 *   renders its retry instead of pretending the organization has no data.
 */
export async function loadPageData<T>(load: Promise<T>): Promise<PageData<T>> {
  try {
    return { status: 'ok', data: await load };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 401) redirect('/login?error=session_expired');
      if (error.status === 403) return PAGE_DATA_FORBIDDEN;
    }
    throw error;
  }
}
