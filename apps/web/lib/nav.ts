/** Exact match or a child path only: `/orders` must not activate `/orders-archive`. */
export function isNavLinkActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}
