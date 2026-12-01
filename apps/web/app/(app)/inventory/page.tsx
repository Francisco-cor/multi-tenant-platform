import type { ReactNode } from 'react';
import Link from 'next/link';
import { Alert, EmptyState } from '@/components/feedback';
import { SubmitButton } from '@/components/submit-button';
import { listBranches, listInventory } from '@/lib/api';
import { getPageContext } from '@/lib/context';
import type { MessageKey } from '@/lib/i18n';
import { getLocaleContext } from '@/lib/locale';
import { firstParam, type SearchParams } from '@/lib/page-params';
import { loadPageData, PAGE_DATA_FORBIDDEN } from '@/lib/page-data';
import { hasPermission } from '@/lib/permissions';
import { reserveInventoryAction } from '../actions';

const ERROR_KEYS: Record<string, MessageKey> = {
  conflict: 'inventory.error.conflict',
  not_found: 'inventory.error.not_found',
  forbidden: 'inventory.error.forbidden',
  invalid_quantity: 'inventory.error.invalid_quantity',
  unavailable: 'inventory.error.unavailable',
};

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<ReactNode> {
  const [{ context, host, token }, { t }] = await Promise.all([
    getPageContext(),
    getLocaleContext(),
  ]);
  const principal = { permissions: context.permissions };
  const canRead = hasPermission(principal, 'inventory:read');
  const canReserve = hasPermission(principal, 'inventory:reserve');
  const branchesLoad = hasPermission(principal, 'branches:read')
    ? await loadPageData(listBranches(token, host))
    : PAGE_DATA_FORBIDDEN;
  const branches = branchesLoad.status === 'ok' ? branchesLoad.data : [];

  const requestedBranch = await firstParam(searchParams, 'branchId');
  const branchId = requestedBranch ?? branches[0]?.id ?? '';
  const itemsLoad =
    canRead && branchId
      ? await loadPageData(listInventory(token, host, branchId))
      : PAGE_DATA_FORBIDDEN;
  const items = itemsLoad.status === 'ok' ? itemsLoad.data : [];
  const hasReadAccess = !canRead ? false : itemsLoad.status === 'ok' || branchId === '';
  const error = await firstParam(searchParams, 'error');
  const errorKey = error ? ERROR_KEYS[error] : undefined;
  const ok = await firstParam(searchParams, 'ok');

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <p className="eyebrow">{t('inventory.eyebrow')}</p>
          <h1>{t('inventory.title')}</h1>
          <p className="lede">{t('inventory.lede')}</p>
        </div>
      </div>

      {ok === 'reserved' ? (
        <Alert tone="success" title={t('inventory.okTitle')}>
          {t('inventory.okBody')}
        </Alert>
      ) : null}
      {error ? (
        <Alert tone="error" title={t('inventory.errorTitle')}>
          {errorKey ? t(errorKey) : t('common.unexpectedError')}
        </Alert>
      ) : null}

      {!hasReadAccess ? (
        <EmptyState title={t('inventory.noAccessTitle')}>
          {t('inventory.noAccessBody', { permission: 'inventory:read' })}
        </EmptyState>
      ) : branches.length === 0 ? (
        <EmptyState title={t('inventory.noBranchesTitle')}>
          {t('inventory.noBranchesBody')} <Link href="/branches">{t('inventory.goBranches')}</Link>
        </EmptyState>
      ) : (
        <>
          <section aria-labelledby="stock-sucursal">
            <div className="section-head">
              <h2 id="stock-sucursal">{t('inventory.stockTitle')}</h2>
              <form method="get" action="/inventory" className="row-actions">
                <label htmlFor="inventory-branch" className="small">
                  {t('inventory.branchLabel')}
                </label>
                <select id="inventory-branch" name="branchId" defaultValue={branchId}>
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
                <button type="submit" className="button button-secondary">
                  {t('inventory.query')}
                </button>
              </form>
            </div>

            {items.length === 0 ? (
              <EmptyState title={t('inventory.emptyTitle')}>{t('inventory.emptyBody')}</EmptyState>
            ) : (
              <div
                className="table-wrap"
                role="region"
                aria-label={t('inventory.tableAria')}
                tabIndex={0}
              >
                <table>
                  <caption>{t('inventory.caption')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('inventory.columnSku')}</th>
                      <th scope="col">{t('inventory.columnProduct')}</th>
                      <th scope="col">{t('inventory.columnAvailable')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => (
                      <tr key={item.productId}>
                        <td className="mono">{item.sku}</td>
                        <td>{item.name}</td>
                        <td>{item.available}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {canReserve && items.length > 0 ? (
            <section className="section card" aria-labelledby="reservar-stock">
              <h2 id="reservar-stock">{t('inventory.reserveTitle')}</h2>
              <form action={reserveInventoryAction} className="form-grid">
                <input type="hidden" name="branchId" value={branchId} />
                <div className="field">
                  <label htmlFor="reserve-product">{t('inventory.productLabel')}</label>
                  <select
                    id="reserve-product"
                    name="productId"
                    required
                    defaultValue={items[0]?.productId}
                  >
                    {items.map((item) => (
                      <option key={item.productId} value={item.productId}>
                        {t('inventory.option', {
                          sku: item.sku,
                          name: item.name,
                          count: item.available,
                        })}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="reserve-quantity">{t('inventory.quantityLabel')}</label>
                  <input
                    id="reserve-quantity"
                    name="quantity"
                    type="number"
                    min="1"
                    max="1000"
                    step="1"
                    defaultValue="1"
                    required
                  />
                </div>
                <SubmitButton pendingLabel={t('inventory.pending')}>
                  {t('inventory.submit')}
                </SubmitButton>
              </form>
              <p className="muted small section">{t('inventory.reserveNote')}</p>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
