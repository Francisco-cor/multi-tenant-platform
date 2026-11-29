/**
 * HMAC proof for the tenant headers injected by middleware.
 *
 * The BFF re-reads `x-tenant-host` to call the API, so a caller that bypasses
 * middleware (direct port, second proxy, future matcher change) must not be
 * able to pick an allowlisted tenant. Middleware signs `slug|host`; the proxy
 * verifies it before forwarding the bearer token.
 *
 * Uses WebCrypto so the same implementation runs in the edge middleware and in
 * the Node.js route handler.
 */

const encoder = new TextEncoder();

async function importKey(secret: string): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqualHex(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

export function tenantProofPayload(slug: string, host: string): string {
  return `${slug}|${host}`;
}

export async function signTenantProof(
  secret: string,
  slug: string,
  host: string,
): Promise<string> {
  const key = await importKey(secret);
  const signature = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(tenantProofPayload(slug, host)),
  );
  return toHex(signature);
}

export async function verifyTenantProof(
  secret: string,
  slug: string,
  host: string,
  proof: string | null,
): Promise<boolean> {
  if (!proof || !/^[0-9a-f]{64}$/u.test(proof)) return false;
  const expected = await signTenantProof(secret, slug, host);
  return timingSafeEqualHex(expected, proof);
}
