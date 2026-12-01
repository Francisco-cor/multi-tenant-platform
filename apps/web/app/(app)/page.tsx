import type { ReactNode } from 'react';
import Link from 'next/link';
import { StatusBadge } from '@/components/badges';
import { Alert, EmptyState } from '@/components/feedback';
import { listBranches, listOrders } from '@/lib/api';
import { getPageContext } from '@/lib/context';
import { formatDate, formatMoney, shortId } from '@/lib/format';
import type { MessageKey } from '@/lib/i18n';
import { getLocaleContext } from '@/lib/locale';
import { firstParam, type SearchParams } from '@/lib/page-params';
import { DASHBOARD_ORDERS_LIMIT } from '@/lib/orders';
import { loadPageData, PAGE_DATA_FORBIDDEN } from '@/lib/page-data';
import { hasPermission } from '@/lib/permissions';

const SWITCH_ERROR_KEYS: Record<string, MessageKey> = {
  switch_forbidden: 'dashboard.error.switch_forbidden',
  switch_failed: 'dashboard.error.switch_failed',
  tenant_invalid: 'dashboard.error.tenant_invalid',
  forbidden: 'dashboard.error.forbidden',
};

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<ReactNode> {
  const [{ context, host, token }, { locale, t }] = await Promise.all([
    getPageContext(),
    getLocaleContext(),
  ]);
  const principal = { permissions: context.permissions };
  const error = await firstParam(searchParams, 'error');
  const errorKey = error ? SWITCH_ERROR_KEYS[error] : undefined;
  const canReadBranches = hasPermission(principal, 'branches:read');
  const canReadOrders = hasPermission(principal, 'orders:read');
  const [branchesLoad, ordersLoad] = await Promise.all([
    canReadBranches
      ? loadPageData(listBranches(token, host))
      : Promise.resolve(PAGE_DATA_FORBIDDEN),
    canReadOrders
      ? loadPageData(listOrders(token, host, { limit: DASHBOARD_ORDERS_LIMIT }))
      : Promise.resolve(PAGE_DATA_FORBIDDEN),
  ]);
  const hasBranchAccess = branchesLoad.status === 'ok';
  const hasOrderAccess = ordersLoad.status === 'ok';
  const branches = hasBranchAccess ? branchesLoad.data : [];
  const recentOrders = hasOrderAccess ? ordersLoad.data.items : [];
  const shownPermissions = context.permissions.slice(0, 12);

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <p className="eyebrow">{t('dashboard.eyebrow')}</p>
          <h1>{t('dashboard.title', { name: context.user.displayName })}</h1>
          <p className="lede">
            {t('dashboard.lede', { organization: context.organization.name, host })}
          </p>
        </div>
        <span className="badge badge-positive">{context.membership.role}</span>
      </div>

      {error ? (
        <Alert tone="error" title={t('dashboard.errorTitle')}>
          {errorKey ? t(errorKey) : t('common.unexpectedError')}
        </Alert>
      ) : null}

      <section aria-labelledby="resumen-org" className="grid">
        <article className="card">
          <p className="card-label">{t('dashboard.org')}</p>
          <h2 id="resumen-org">{context.organization.name}</h2>
          <p className="muted small">
            {t('dashboard.orgMeta', {
              slug: context.organization.slug,
              status: context.organization.status,
            })}
          </p>
        </article>
        <article className="card">
          <p className="card-label">{t('dashboard.role')}</p>
          <p className="metric">{context.membership.role}</p>
          <p className="muted small">{context.roles.join(', ')}</p>
        </article>
        <article className="card">
          <p className="card-label">{t('dashboard.branches')}</p>
          <p className="metric">{hasBranchAccess ? branches.length : '—'}</p>
          <p className="muted small">
            {hasBranchAccess ? (
              <Link href="/branches">{t('dashboard.viewBranches')}</Link>
            ) : (
              t('dashboard.noBranchAccess')
            )}
          </p>
        </article>
        <article className="card">
          <p className="card-label">{t('dashboard.orders')}</p>
          <p className="metric">{hasOrderAccess ? recentOrders.length : '—'}</p>
          <p className="muted small">
            {hasOrderAccess ? (
              <>
                <Link href="/orders">{t('dashboard.viewOrders')}</Link>
                {recentOrders.length > 0
                  ? ` · ${t('dashboard.latestShown', { count: recentOrders.length })}`
                  : null}
              </>
            ) : (
              t('dashboard.noOrderAccess')
            )}
          </p>
        </article>
      </section>

      <section className="section" aria-labelledby="pedidos-recientes">
        <div className="section-head">
          <h2 id="pedidos-recientes">{t('dashboard.recentTitle')}</h2>
          {hasOrderAccess ? <Link href="/orders">{t('dashboard.all')}</Link> : null}
        </div>
        {!hasOrderAccess ? (
          <EmptyState title={t('dashboard.noOrdersPermissionTitle')}>
            {t('dashboard.noOrdersPermissionBody', { permission: 'orders:read' })}
          </EmptyState>
        ) : recentOrders.length === 0 ? (
          <EmptyState title={t('dashboard.emptyOrdersTitle')}>
            {t('dashboard.emptyOrdersBody')}
          </EmptyState>
        ) : (
          <div
            className="table-wrap"
            role="region"
            aria-label={t('dashboard.tableAria')}
            tabIndex={0}
          >
            <table>
              <caption>{t('dashboard.tableCaption', { count: recentOrders.length })}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('dashboard.columnOrder')}</th>
                  <th scope="col">{t('dashboard.columnAmount')}</th>
                  <th scope="col">{t('dashboard.columnStatus')}</th>
                  <th scope="col">{t('dashboard.columnCreated')}</th>
                </tr>
              </thead>
              <tbody>
                {recentOrders.map((order) => (
                  <tr key={order.id}>
                    <td className="mono">{shortId(order.id)}</td>
                    <td>{formatMoney(order.amountCents, order.currency, locale)}</td>
                    <td>
                      <StatusBadge status={order.status} />
                    </td>
                    <td>{formatDate(order.createdAt, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="section" aria-labelledby="permisos">
        <div className="section-head">
          <h2 id="permisos">{t('dashboard.permissionsTitle')}</h2>
          <span className="muted small">
            {t('dashboard.permissionsCount', { count: context.permissions.length })}
          </span>
        </div>
        <div className="card">
          <p className="muted small">{t('dashboard.permissionsNote')}</p>
          <ul className="permission-list" aria-label={t('dashboard.permissionsAria')}>
            {shownPermissions.map((permission) => (
              <li key={permission}>{permission}</li>
            ))}
            {context.permissions.length > shownPermissions.length ? (
              <li>
                {t('dashboard.more', {
                  count: context.permissions.length - shownPermissions.length,
                })}
              </li>
            ) : null}
          </ul>
        </div>
      </section>
    </div>
  );
}
