import type { ReactNode } from 'react';
import { statusTone } from '@/lib/format';
import type { MessageKey } from '@/lib/i18n';
import { getLocaleContext } from '@/lib/locale';

const STATUS_KEYS: Record<string, MessageKey> = {
  active: 'status.active',
  archived: 'status.archived',
  suspended: 'status.suspended',
  invited: 'status.invited',
  removed: 'status.removed',
  pending: 'status.pending',
  pending_payment: 'status.pending_payment',
  paid: 'status.paid',
  processing: 'status.processing',
  completed: 'status.completed',
  cancelled: 'status.cancelled',
  failed: 'status.failed',
  ready: 'status.ready',
  expired: 'status.expired',
  deleted: 'status.deleted',
  draft: 'status.draft',
};

export async function StatusBadge({ status }: { status: string }): Promise<ReactNode> {
  const { t } = await getLocaleContext();
  const tone = statusTone(status);
  const key = STATUS_KEYS[status];
  return (
    <span className={`badge badge-${tone}`}>
      <span className="badge-dot" aria-hidden="true" />
      {key ? t(key) : status}
    </span>
  );
}

export function RoleBadge({ role }: { role: string }): ReactNode {
  return <span className="badge badge-neutral">{role}</span>;
}
