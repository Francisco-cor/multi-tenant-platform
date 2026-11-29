import type { ReactNode } from 'react';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { NavLink } from '@/components/nav-link';
import { RoleBadge } from '@/components/badges';
import { getPageContext } from '@/lib/context';
import { appName } from '@/lib/config';
import { brandInitials } from '@/lib/branding';
import type { MessageKey } from '@/lib/i18n';
import { getLocaleContext } from '@/lib/locale';
import { hasPermission, type Permission } from '@/lib/permissions';

const NAV: Array<{ href: string; labelKey: MessageKey; permission?: Permission }> = [
  { href: '/', labelKey: 'shell.nav.dashboard' },
  { href: '/branches', labelKey: 'shell.nav.branches', permission: 'branches:read' },
  { href: '/orders', labelKey: 'shell.nav.orders', permission: 'orders:read' },
  { href: '/inventory', labelKey: 'shell.nav.inventory', permission: 'inventory:read' },
  { href: '/files', labelKey: 'shell.nav.files', permission: 'files:read' },
  { href: '/members', labelKey: 'shell.nav.members', permission: 'members:read' },
  { href: '/settings', labelKey: 'shell.nav.settings', permission: 'organization:update' },
];

export default async function AppLayout({ children }: { children: ReactNode }): Promise<ReactNode> {
  const [{ context, me, tenant }, { t }] = await Promise.all([
    getPageContext(),
    getLocaleContext(),
  ]);
  const principal = { permissions: context.permissions };
  const links = NAV.filter((item) => !item.permission || hasPermission(principal, item.permission));
  const organization = context.organization;

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="container">
          <div className="site-header-inner">
            <NavLink href="/">
              <span className="brand">
                <span className="brand-mark" aria-hidden="true">
                  {brandInitials(appName)}
                </span>
                <span>
                  <span className="brand-sub">{appName}</span>
                  {organization.name}
                </span>
              </span>
            </NavLink>
            <span className="header-spacer" />
            <div className="header-actions">
              {me.organizations.length > 1 ? (
                <form
                  className="tenant-switcher"
                  action="/api/auth/switch-organization"
                  method="post"
                >
                  <label className="small" htmlFor="organization-switch">
                    {t('shell.organization')}
                  </label>
                  <select id="organization-switch" name="slug" defaultValue={organization.slug}>
                    {me.organizations.map((candidate) => (
                      <option key={candidate.id} value={candidate.slug}>
                        {candidate.name}
                      </option>
                    ))}
                  </select>
                  <button type="submit" className="button button-secondary">
                    {t('shell.switch')}
                  </button>
                </form>
              ) : null}
              <div className="small">
                <span className="muted">{t('shell.session')} </span>
                {context.user.displayName}
                <RoleBadge role={context.membership.role} />
              </div>
              <form action="/api/auth/logout" method="post">
                <button type="submit" className="button button-secondary">
                  {t('shell.logout')}
                </button>
              </form>
            </div>
          </div>
          <nav className="nav" aria-label={t('shell.primaryNavigation')}>
            {links.map((item) => (
              <NavLink key={item.href} href={item.href}>
                {t(item.labelKey)}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>

      <main id="main" className="container" tabIndex={-1}>
        {children}
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <p>
            {t('shell.footer', {
              host: tenant.host,
              organization: organization.name,
            })}
          </p>
          <LocaleSwitcher />
        </div>
      </footer>
    </div>
  );
}
