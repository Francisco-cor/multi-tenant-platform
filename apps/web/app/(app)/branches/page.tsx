import type { ReactNode } from 'react';
import { StatusBadge } from '@/components/badges';
import { Alert, EmptyState } from '@/components/feedback';
import { SubmitButton } from '@/components/submit-button';
import { listBranches } from '@/lib/api';
import { getPageContext } from '@/lib/context';
import type { MessageKey } from '@/lib/i18n';
import { getLocaleContext } from '@/lib/locale';
import { firstParam, type SearchParams } from '@/lib/page-params';
import { loadPageData, PAGE_DATA_FORBIDDEN } from '@/lib/page-data';
import { hasPermission } from '@/lib/permissions';
import { createBranchAction } from '../actions';

const ERROR_KEYS: Record<string, MessageKey> = {
  invalid: 'branches.error.invalid',
  conflict: 'branches.error.conflict',
  forbidden: 'branches.error.forbidden',
  unavailable: 'branches.error.unavailable',
};

export default async function BranchesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<ReactNode> {
  const [{ context, host, token }, { t }] = await Promise.all([
    getPageContext(),
    getLocaleContext(),
  ]);
  const principal = { permissions: context.permissions };
  const canRead = hasPermission(principal, 'branches:read');
  const canCreate = hasPermission(principal, 'branches:create');
  const branchesLoad = canRead
    ? await loadPageData(listBranches(token, host))
    : PAGE_DATA_FORBIDDEN;
  const branches = branchesLoad.status === 'ok' ? branchesLoad.data : [];
  const hasReadAccess = branchesLoad.status === 'ok';
  const error = await firstParam(searchParams, 'error');
  const errorKey = error ? ERROR_KEYS[error] : undefined;
  const ok = await firstParam(searchParams, 'ok');

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <p className="eyebrow">{t('branches.eyebrow')}</p>
          <h1>{t('branches.title')}</h1>
          <p className="lede">{t('branches.lede', { organization: context.organization.name })}</p>
        </div>
      </div>

      {ok === 'branch_created' ? (
        <Alert tone="success" title={t('branches.okTitle')}>
          {t('branches.okBody')}
        </Alert>
      ) : null}
      {error ? (
        <Alert tone="error" title={t('branches.errorTitle')}>
          {errorKey ? t(errorKey) : t('common.unexpectedError')}
        </Alert>
      ) : null}

      {!hasReadAccess ? (
        <EmptyState title={t('branches.noAccessTitle')}>
          {t('branches.noAccessBody', { permission: 'branches:read' })}
        </EmptyState>
      ) : (
        <section aria-labelledby="lista-sucursales">
          <div className="section-head">
            <h2 id="lista-sucursales">{t('branches.listTitle')}</h2>
            <span className="muted small">{t('branches.total', { count: branches.length })}</span>
          </div>
          {branches.length === 0 ? (
            <EmptyState title={t('branches.emptyTitle')}>
              {canCreate ? t('branches.emptyCreate') : t('branches.emptyAsk')}
            </EmptyState>
          ) : (
            <div
              className="table-wrap"
              role="region"
              aria-label={t('branches.tableAria')}
              tabIndex={0}
            >
              <table>
                <caption>{t('branches.caption')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('branches.columnName')}</th>
                    <th scope="col">{t('branches.columnSlug')}</th>
                    <th scope="col">{t('branches.columnDescription')}</th>
                    <th scope="col">{t('branches.columnStatus')}</th>
                  </tr>
                </thead>
                <tbody>
                  {branches.map((branch) => (
                    <tr key={branch.id}>
                      <td>{branch.name}</td>
                      <td className="mono">{branch.slug}</td>
                      <td className="muted">{branch.description || '—'}</td>
                      <td>
                        <StatusBadge status={branch.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {canCreate ? (
        <section className="section card" aria-labelledby="crear-sucursal">
          <h2 id="crear-sucursal">{t('branches.formTitle')}</h2>
          <p className="muted small">{t('branches.formHint')}</p>
          <form action={createBranchAction} className="form-grid">
            <div className="field">
              <label htmlFor="branch-name">{t('branches.nameLabel')}</label>
              <input id="branch-name" name="name" required maxLength={120} autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="branch-slug">{t('branches.slugLabel')}</label>
              <input
                id="branch-slug"
                name="slug"
                required
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                maxLength={63}
                autoComplete="off"
                aria-describedby="branch-slug-hint"
              />
              <span id="branch-slug-hint" className="field-hint">
                {t('branches.slugHint')}
              </span>
            </div>
            <div className="field">
              <label htmlFor="branch-description">{t('branches.descriptionLabel')}</label>
              <input
                id="branch-description"
                name="description"
                maxLength={500}
                autoComplete="off"
              />
            </div>
            <SubmitButton pendingLabel={t('branches.pending')}>{t('branches.submit')}</SubmitButton>
          </form>
        </section>
      ) : null}
    </div>
  );
}
