/**
 * Safe post-login redirect targets.
 *
 * Only same-origin absolute paths are accepted: a `next` parameter must never
 * become an open redirect after an OIDC round-trip or a dev login.
 */

const MAX_NEXT_LENGTH = 2048;

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function safeNextPath(value: string | null | undefined): string | null {
  if (!value) return null;
  const candidate = value.trim();
  if (candidate.length === 0 || candidate.length > MAX_NEXT_LENGTH) return null;
  if (!candidate.startsWith('/') || candidate.startsWith('//')) return null;
  if (candidate.includes('\\') || hasControlCharacter(candidate)) return null;

  // Parse against a fixed origin as a second check: encoded schemes and
  // protocol-relative forms must not change the origin.
  try {
    const parsed = new URL(candidate, 'https://redirect.invalid');
    if (parsed.origin !== 'https://redirect.invalid') return null;
  } catch {
    return null;
  }
  return candidate;
}
