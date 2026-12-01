import type { ReactNode } from 'react';
import { StatusBadge } from '@/components/badges';
import { Alert, EmptyState } from '@/components/feedback';
import { SubmitButton } from '@/components/submit-button';
import { listFiles } from '@/lib/api';
import { getPageContext } from '@/lib/context';
import { formatBytes, formatDate, maxFileSizeLabel, shortId } from '@/lib/format';
import type { MessageKey } from '@/lib/i18n';
import { getLocaleContext } from '@/lib/locale';
import { firstParam, type SearchParams } from '@/lib/page-params';
import { loadPageData, PAGE_DATA_FORBIDDEN } from '@/lib/page-data';
import { hasPermission } from '@/lib/permissions';

const ERROR_KEYS: Record<string, MessageKey> = {
  csrf: 'files.error.csrf',
  file_required: 'files.error.file_required',
  malformed: 'files.error.malformed',
  file_too_large: 'files.error.file_too_large',
  invalid_file: 'files.error.invalid_file',
  forbidden: 'files.error.forbidden',
  storage_unavailable: 'files.error.storage_unavailable',
  upload_expired: 'files.error.upload_expired',
  upload_conflict: 'files.error.upload_conflict',
  tenant_required: 'files.error.tenant_required',
};

export default async function FilesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<ReactNode> {
  const [{ context, host, token }, { locale, t }] = await Promise.all([
    getPageContext(),
    getLocaleContext(),
  ]);
  const principal = { permissions: context.permissions };
  const canRead = hasPermission(principal, 'files:read');
  const canUpload = hasPermission(principal, 'files:upload');
  const filesLoad = canRead ? await loadPageData(listFiles(token, host)) : PAGE_DATA_FORBIDDEN;
  const files = filesLoad.status === 'ok' ? filesLoad.data : [];
  const hasReadAccess = filesLoad.status === 'ok';
  const error = await firstParam(searchParams, 'error');
  const errorKey = error ? ERROR_KEYS[error] : undefined;
  const ok = await firstParam(searchParams, 'ok');
  const maxSize = maxFileSizeLabel();

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <p className="eyebrow">{t('files.eyebrow')}</p>
          <h1>{t('files.title')}</h1>
          <p className="lede">{t('files.lede')}</p>
        </div>
      </div>

      {ok === 'uploaded' ? (
        <Alert tone="success" title={t('files.okTitle')}>
          {t('files.okBody')}
        </Alert>
      ) : null}
      {error ? (
        <Alert tone="error" title={t('files.errorTitle')}>
          {errorKey ? t(errorKey, { max: maxSize }) : t('common.unexpectedError')}
        </Alert>
      ) : null}

      {canUpload ? (
        <section className="card" aria-labelledby="subir-archivo">
          <h2 id="subir-archivo">{t('files.uploadTitle')}</h2>
          <form
            action="/api/files/upload"
            method="post"
            encType="multipart/form-data"
            className="form-grid"
          >
            <div className="field">
              <label htmlFor="file-input">{t('files.fileLabel')}</label>
              <input
                id="file-input"
                name="file"
                type="file"
                required
                accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain,text/csv"
                aria-describedby="file-hint"
              />
              <span id="file-hint" className="field-hint">
                {t('files.fileHint', { max: maxSize })}
              </span>
            </div>
            <SubmitButton pendingLabel={t('files.pending')}>{t('files.submit')}</SubmitButton>
          </form>
        </section>
      ) : null}

      <section className="section" aria-labelledby="lista-archivos">
        <div className="section-head">
          <h2 id="lista-archivos">{t('files.listTitle')}</h2>
          <span className="muted small">{t('files.visible', { count: files.length })}</span>
        </div>
        {!hasReadAccess ? (
          <EmptyState title={t('files.noAccessTitle')}>
            {t('files.noAccessBody', { permission: 'files:read' })}
          </EmptyState>
        ) : files.length === 0 ? (
          <EmptyState title={t('files.emptyTitle')}>
            {canUpload ? t('files.emptyUpload') : t('files.emptyNone')}
          </EmptyState>
        ) : (
          <div className="table-wrap" role="region" aria-label={t('files.tableAria')} tabIndex={0}>
            <table>
              <caption>{t('files.caption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('files.columnFile')}</th>
                  <th scope="col">{t('files.columnType')}</th>
                  <th scope="col">{t('files.columnSize')}</th>
                  <th scope="col">{t('files.columnStatus')}</th>
                  <th scope="col">{t('files.columnCreated')}</th>
                </tr>
              </thead>
              <tbody>
                {files.map((file) => (
                  <tr key={file.id}>
                    <td title={file.id}>
                      {file.filename}
                      <span className="muted small mono"> · {shortId(file.id)}</span>
                    </td>
                    <td className="mono small">{file.contentType}</td>
                    <td>{formatBytes(file.sizeActual ?? file.sizeExpected)}</td>
                    <td>
                      <StatusBadge status={file.status} />
                    </td>
                    <td>{formatDate(file.createdAt, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
