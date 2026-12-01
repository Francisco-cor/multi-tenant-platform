import type { ReactNode } from 'react';
import Link from 'next/link';
import { StatusBadge } from '@/components/badges';
import { Alert, EmptyState } from '@/components/feedback';
import { SubmitButton } from '@/components/submit-button';
import { listBranches, listOrders } from '@/lib/api';
import { getPageContext } from '@/lib/context';
import { formatDate, formatMoney, shortId } from '@/lib/format';
import { resolveOrderNonce } from '@/lib/idempotency';
import type { MessageKey } from '@/lib/i18n';
import { getLocaleContext } from '@/lib/locale';
import { firstParam, type SearchParams } from '@/lib/page-params';
import {
  nextOrdersHref,
  normalizeOrderCursor,
  ORDERS_PAGE_SIZE,
  previousOrdersHref,
  decodeOrderTrail,
} from '@/lib/orders';
import { loadPageData, PAGE_DATA_FORBIDDEN } from '@/lib/page-data';
import { hasPermission } from '@/lib/permissions';
import { createOrderAction } from '../actions';

const ERROR_KEYS: Record<string, MessageKey> = {
  invalid_amount: 'orders.error.invalid_amount',
  invalid_currency: 'orders.error.invalid_currency',
  invalid_request: 'orders.error.invalid_request',
  forbidden: 'orders.error.forbidden',
  conflict: 'orders.error.conflict',
  unavailable: 'orders.error.unavailable',
};

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<ReactNode> {
  const [{ context, host, token }, { locale, t }] = await Promise.all([
    getPageContext(),
    getLocaleContext(),
  ]);
  const principal = { permissions: context.permissions };
  const canRead = hasPermission(principal, 'orders:read');
  const canCreate = hasPermission(principal, 'orders:create');
  const canReadBranches = hasPermission(principal, 'branches:read');

  const requestedCursor = normalizeOrderCursor(await firstParam(searchParams, 'cursor'));
  const trail = decodeOrderTrail(await firstParam(searchParams, 'trail'));
  const [ordersLoad, branchesLoad] = await Promise.all([
    canRead
      ? loadPageData(
          listOrders(token, host, {
            limit: ORDERS_PAGE_SIZE,
            ...(requestedCursor ? { cursor: requestedCursor } : {}),
          }),
        )
      : Promise.resolve(PAGE_DATA_FORBIDDEN),
    canReadBranches
      ? loadPageData(listBranches(token, host))
      : Promise.resolve(PAGE_DATA_FORBIDDEN),
  ]);
  const orderPage = ordersLoad.status === 'ok' ? ordersLoad.data : null;
  const orderItems = orderPage?.items ?? [];
  const branchItems = branchesLoad.status === 'ok' ? branchesLoad.data : [];
  const hasReadAccess = orderPage !== null;
  const nextHref = nextOrdersHref(orderPage?.nextCursor ?? null, requestedCursor, trail);
  const previousHref = previousOrdersHref(requestedCursor, trail);
  const error = await firstParam(searchParams, 'error');
  const errorKey = error ? ERROR_KEYS[error] : undefined;
  const ok = await firstParam(searchParams, 'ok');
  const idempotencyNonce = resolveOrderNonce(await firstParam(searchParams, 'intent'));

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <p className="eyebrow">{t('orders.eyebrow')}</p>
          <h1>{t('orders.title')}</h1>
          <p className="lede">{t('orders.lede', { organization: context.organization.name })}</p>
        </div>
        {hasReadAccess ? (
          <span className="muted small">{t('orders.pageCount', { count: orderItems.length })}</span>
        ) : null}
      </div>

      {ok === 'order_created' ? (
        <Alert tone="success" title={t('orders.okTitle')}>
          {t('orders.okBody')}
        </Alert>
      ) : null}
      {error ? (
        <Alert tone="error" title={t('orders.errorTitle')}>
          {errorKey ? t(errorKey) : t('common.unexpectedError')}
        </Alert>
      ) : null}

      {!hasReadAccess ? (
        <EmptyState title={t('orders.noAccessTitle')}>
          {t('orders.noAccessBody', { permission: 'orders:read' })}
        </EmptyState>
      ) : orderItems.length === 0 ? (
        <EmptyState title={t('orders.emptyTitle')}>
          {canCreate ? t('orders.emptyCreate') : t('orders.emptyNone')}
        </EmptyState>
      ) : (
        <>
          <div className="table-wrap" role="region" aria-label={t('orders.tableAria')} tabIndex={0}>
            <table>
              <caption>{t('orders.caption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('orders.columnOrder')}</th>
                  <th scope="col">{t('orders.columnBranch')}</th>
                  <th scope="col">{t('orders.columnAmount')}</th>
                  <th scope="col">{t('orders.columnStatus')}</th>
                  <th scope="col">{t('orders.columnCreated')}</th>
                </tr>
              </thead>
              <tbody>
                {orderItems.map((order) => {
                  const branch = branchItems.find((candidate) => candidate.id === order.branchId);
                  return (
                    <tr key={order.id}>
                      <td className="mono" title={order.id}>
                        {shortId(order.id)}
                      </td>
                      <td>{branch?.name ?? order.branchId}</td>
                      <td>{formatMoney(order.amountCents, order.currency, locale)}</td>
                      <td>
                        <StatusBadge status={order.status} />
                      </td>
                      <td>{formatDate(order.createdAt, locale)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {previousHref || nextHref ? (
            <nav className="row-actions" aria-label={t('orders.pagination')}>
              {previousHref ? (
                <Link className="button button-secondary" href={previousHref} rel="prev">
                  {t('orders.previous')}
                </Link>
              ) : null}
              {nextHref ? (
                <Link className="button button-secondary" href={nextHref} rel="next">
                  {t('orders.next')}
                </Link>
              ) : null}
            </nav>
          ) : null}
        </>
      )}

      {canCreate ? (
        <section className="section card" aria-labelledby="crear-pedido">
          <h2 id="crear-pedido">{t('orders.formTitle')}</h2>
          {branchItems.length === 0 ? (
            <p className="muted">
              {t('orders.needsBranch')} <Link href="/branches">{t('orders.createBranch')}</Link>
            </p>
          ) : (
            <form action={createOrderAction} className="form-grid">
              <input type="hidden" name="idempotencyKey" value={idempotencyNonce} />
              <div className="field">
                <label htmlFor="order-branch">{t('orders.branchLabel')}</label>
                <select
                  id="order-branch"
                  name="branchId"
                  required
                  defaultValue={branchItems[0]?.id}
                >
                  {branchItems.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="order-amount">{t('orders.amountLabel')}</label>
                <input
                  id="order-amount"
                  name="amount"
                  type="number"
                  min="0.01"
                  max="1000000"
                  step="0.01"
                  required
                  inputMode="decimal"
                  aria-describedby="order-amount-hint"
                />
                <span id="order-amount-hint" className="field-hint">
                  {t('orders.amountHint')}
                </span>
              </div>
              <div className="field">
                <label htmlFor="order-currency">{t('orders.currencyLabel')}</label>
                <select id="order-currency" name="currency" defaultValue="USD">
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="MXN">MXN</option>
                </select>
              </div>
              <SubmitButton pendingLabel={t('orders.pending')}>{t('orders.submit')}</SubmitButton>
            </form>
          )}
          <p className="muted small section">{t('orders.idempotencyNote')}</p>
        </section>
      ) : null}
    </div>
  );
}
