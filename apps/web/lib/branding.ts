/**
 * Product branding derived from configuration instead of a hardcoded vertical.
 * Pure functions so the shell can be tested without Next.js runtime.
 */

export function brandInitials(appName: string): string {
  const parts = appName
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2);
  if (parts.length === 0) return 'AP';
  return parts
    .map((part) => part.charAt(0).toUpperCase())
    .join('')
    .slice(0, 2);
}

export function documentTitle(appName: string, label: string | null): string {
  return label ? `${label} · ${appName}` : appName;
}

export function documentTitleTemplate(appName: string, label: string | null): string {
  return label ? `%s · ${label} · ${appName}` : `%s · ${appName}`;
}
