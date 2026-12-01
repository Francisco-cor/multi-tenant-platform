import type { ReactNode } from 'react';
import { RoleBadge, StatusBadge } from '@/components/badges';
import { Alert, EmptyState } from '@/components/feedback';
import { SubmitButton } from '@/components/submit-button';
import { listMembers } from '@/lib/api';
import { getPageContext } from '@/lib/context';
import type { MessageKey } from '@/lib/i18n';
import { getLocaleContext } from '@/lib/locale';
import { firstParam, type SearchParams } from '@/lib/page-params';
import { loadPageData, PAGE_DATA_FORBIDDEN } from '@/lib/page-data';
import { hasPermission } from '@/lib/permissions';
import { inviteMemberAction, removeMemberAction } from '../actions';

const ERROR_KEYS: Record<string, MessageKey> = {
  invalid_email: 'members.error.invalid_email',
  conflict: 'members.error.conflict',
  forbidden: 'members.error.forbidden',
  not_found: 'members.error.not_found',
  invalid: 'members.error.invalid',
  unavailable: 'members.error.unavailable',
};

const ROLES = ['operator', 'manager', 'auditor', 'admin'];

export default async function MembersPage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<ReactNode> {
  const [{ context, host, token }, { t }] = await Promise.all([
    getPageContext(),
    getLocaleContext(),
  ]);
  const principal = { permissions: context.permissions };
  const canRead = hasPermission(principal, 'members:read');
  const canInvite = hasPermission(principal, 'members:invite');
  const canRemove = hasPermission(principal, 'members:remove');
  const membersLoad = canRead ? await loadPageData(listMembers(token, host)) : PAGE_DATA_FORBIDDEN;
  const members = membersLoad.status === 'ok' ? membersLoad.data : [];
  const hasReadAccess = membersLoad.status === 'ok';
  const error = await firstParam(searchParams, 'error');
  const errorKey = error ? ERROR_KEYS[error] : undefined;
  const ok = await firstParam(searchParams, 'ok');

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <p className="eyebrow">{t('members.eyebrow')}</p>
          <h1>{t('members.title')}</h1>
          <p className="lede">{t('members.lede', { organization: context.organization.name })}</p>
        </div>
      </div>

      {ok === 'invited' ? (
        <Alert tone="success" title={t('members.okInvitedTitle')}>
          {t('members.okInvitedBody')}
        </Alert>
      ) : null}
      {ok === 'removed' ? (
        <Alert tone="success" title={t('members.okRemovedTitle')}>
          {t('members.okRemovedBody')}
        </Alert>
      ) : null}
      {error ? (
        <Alert tone="error" title={t('members.errorTitle')}>
          {errorKey ? t(errorKey) : t('common.unexpectedError')}
        </Alert>
      ) : null}

      {!hasReadAccess ? (
        <EmptyState title={t('members.noAccessTitle')}>
          {t('members.noAccessBody', { permission: 'members:read' })}
        </EmptyState>
      ) : members.length === 0 ? (
        <EmptyState title={t('members.emptyTitle')} />
      ) : (
        <div className="table-wrap" role="region" aria-label={t('members.tableAria')} tabIndex={0}>
          <table>
            <caption>{t('members.caption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('members.columnPerson')}</th>
                <th scope="col">{t('members.columnEmail')}</th>
                <th scope="col">{t('members.columnRole')}</th>
                <th scope="col">{t('members.columnStatus')}</th>
                {canRemove ? <th scope="col">{t('members.columnActions')}</th> : null}
              </tr>
            </thead>
            <tbody>
              {members.map((member) => {
                const isSelf = member.userId === context.user.id;
                return (
                  <tr key={member.id}>
                    <td>
                      {member.displayName ?? member.userId}
                      {isSelf ? <span className="muted small"> {t('members.you')}</span> : null}
                    </td>
                    <td className="muted">{member.email ?? '—'}</td>
                    <td>
                      <RoleBadge role={member.role} />
                    </td>
                    <td>
                      <StatusBadge status={member.status} />
                    </td>
                    {canRemove ? (
                      <td>
                        {isSelf ? (
                          <span className="muted small">—</span>
                        ) : (
                          <form action={removeMemberAction} className="inline-form">
                            <input type="hidden" name="membershipId" value={member.id} />
                            <SubmitButton
                              className="button button-danger"
                              pendingLabel={t('members.removing')}
                            >
                              {t('members.remove')}
                            </SubmitButton>
                          </form>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {canInvite ? (
        <section className="section card" aria-labelledby="invitar-miembro">
          <h2 id="invitar-miembro">{t('members.inviteTitle')}</h2>
          <p className="muted small">{t('members.inviteHint')}</p>
          <form action={inviteMemberAction} className="form-grid">
            <div className="field">
              <label htmlFor="invite-email">{t('members.emailLabel')}</label>
              <input
                id="invite-email"
                name="email"
                type="email"
                required
                maxLength={320}
                autoComplete="email"
              />
            </div>
            <div className="field">
              <label htmlFor="invite-role">{t('members.roleLabel')}</label>
              <select id="invite-role" name="role" defaultValue="operator">
                {ROLES.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </div>
            <SubmitButton pendingLabel={t('members.inviting')}>
              {t('members.inviteSubmit')}
            </SubmitButton>
          </form>
        </section>
      ) : null}
    </div>
  );
}
