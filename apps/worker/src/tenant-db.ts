import {
  sql,
  withTenantTransaction,
  type DatabaseExecutor,
  type DatabaseHandle,
} from '@platform/db';

const SAFE_ROLE_PATTERN = /^[a-z_][a-z0-9_]*$/i;

/**
 * Role assumed for tenant-scoped work. It must be the RLS-restricted app role:
 * the DB branch removes BYPASSRLS from the worker role, and tenant handlers have
 * no business reading across tenants (item 10). Configurable, safe by default.
 */
export const WORKER_TENANT_ROLE = (() => {
  const configured = process.env.WORKER_TENANT_ROLE ?? 'platform_app';
  if (!SAFE_ROLE_PATTERN.test(configured)) throw new Error('worker_tenant_role_invalid');
  return configured;
})();

/** Statement timeout applied to global worker transactions (P3-2). */
const GLOBAL_STATEMENT_TIMEOUT = '5s';

/** Every tenant-scoped worker query must establish role and app.tenant_id locally. */
export function workerTenantTransaction<T>(
  db: DatabaseHandle,
  tenantId: string,
  requestId: string,
  callback: (tx: DatabaseExecutor) => Promise<T>,
): Promise<T> {
  // Always run tenant work as the RLS-restricted role, never as the handle's
  // (possibly bypassing) global role.
  return withTenantTransaction(db, { tenantId, requestId }, callback, {
    role: WORKER_TENANT_ROLE,
  });
}

/** Global worker operations (relay/schedulers) run only on the dedicated worker role. */
export function workerGlobalTransaction<T>(
  db: DatabaseHandle,
  callback: (tx: DatabaseExecutor) => Promise<T>,
): Promise<T> {
  return db.db.transaction(async (tx) => {
    if (db.role) await tx.execute(sql.raw(`set local role "${db.role}"`));
    // ALTER ROLE ... SET statement_timeout does not apply after SET ROLE, so
    // apply it explicitly per transaction.
    await tx.execute(sql.raw(`set local statement_timeout = '${GLOBAL_STATEMENT_TIMEOUT}'`));
    return callback(tx);
  });
}

/** Maintenance tasks whose row work is tenant-scoped. */
export type TenantSweepTask = 'expire_reservations' | 'reconcile_payments' | 'gc_files';

/**
 * Tenants with work for a tenant-scoped maintenance task.
 *
 * The listing runs on the global worker handle: `platform_worker` has no
 * SELECT on the tenant tables (0025), so it goes through the read-only
 * SECURITY DEFINER helper `platform_due_tenants` (0035) and learns tenant ids
 * only. Each tenant's row work must then run as `platform_app` inside
 * `workerTenantTransaction`, so RLS and `app.tenant_id` apply normally.
 */
export async function dueTenantIds(db: DatabaseHandle, task: TenantSweepTask): Promise<string[]> {
  const rows = await workerGlobalTransaction(db, (tx) =>
    tx.execute<{ tenant_id: string }>(
      sql`select t as tenant_id from public.platform_due_tenants(${task}) t`,
    ),
  );
  return rows.map((row) => row.tenant_id);
}
