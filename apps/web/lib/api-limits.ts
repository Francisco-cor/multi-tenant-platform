/**
 * Limits shared by the BFF proxy and the server-side API calls made from React
 * Server Components. Keeping one source avoids the BFF and the pages disagreeing
 * about how long an upstream request may take.
 */

/** Server-to-server request budget. */
export const UPSTREAM_TIMEOUT_MS = 15_000;
