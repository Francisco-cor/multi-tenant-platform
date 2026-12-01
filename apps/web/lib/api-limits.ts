/**
 * Limits shared by the BFF proxy and the server-side API calls made from React
 * Server Components. Keeping one source avoids the BFF and the pages disagreeing
 * about how long an upstream request may take.
 */

/** Server-to-server request budget. */
export const UPSTREAM_TIMEOUT_MS = 15_000;

/** Hard cap for a proxied request body; the BFF streams it and never buffers more. */
export const MAX_PROXY_BODY_BYTES = 12 * 1024 * 1024;

/** Hard cap for an upstream response, buffered by apiTransport on both call paths. */
export const MAX_UPSTREAM_RESPONSE_BYTES = 12 * 1024 * 1024;
