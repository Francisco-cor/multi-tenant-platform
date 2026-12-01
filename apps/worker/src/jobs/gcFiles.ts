import { sql } from '@platform/db';
import type { DatabaseHandle } from '@platform/db';
import { dueTenantIds, workerTenantTransaction } from '../tenant-db.js';
import { workerMetrics } from '../worker-metrics.js';

export interface GcFilesResult {
  expiredCount: number;
  deletedCount: number;
  failedCount: number;
  durationMs: number;
}

interface GcFilesOptions {
  batchSize?: number;
  now?: Date;
  signal?: AbortSignal;
}

/**
 * GC one tenant's orphan / expired file uploads.
 *
 * The object is deleted **before** the row is marked `expired`: a failed S3
 * delete leaves the row `pending`, so the next tick retries it instead of
 * leaking the object forever (P2-9). Failures are counted and returned.
 *
 * Both statements run as `platform_app` inside a tenant transaction; the row
 * selection and the final update are separate transactions because the S3
 * calls must not hold a row lock.
 */
async function gcTenantFiles(
  db: DatabaseHandle,
  tenantId: string,
  s3: { deleteObject(key: string): Promise<void> },
  options: GcFilesOptions,
): Promise<GcFilesResult> {
  const batchSize = options.batchSize ?? 100;
  const now = options.now ?? new Date();
  const start = Date.now();

  const expired = await workerTenantTransaction(db, tenantId, 'maintenance:gc_files', (tx) =>
    tx.execute<{ id: string; key: string; tenant_id: string }>(sql`
      select id, key, tenant_id
      from files
      where tenant_id = ${tenantId}::uuid
        and status = 'pending'
        and expires_at <= ${now.toISOString()}::timestamptz
      order by expires_at
      limit ${batchSize}
      for update skip locked
    `),
  );

  if (expired.length === 0) {
    return { expiredCount: 0, deletedCount: 0, failedCount: 0, durationMs: Date.now() - start };
  }

  const deletedIds: string[] = [];
  let failed = 0;
  for (const file of expired) {
    if (options.signal?.aborted) break;
    try {
      await s3.deleteObject(file.key);
      deletedIds.push(file.id);
    } catch {
      // Keep the row pending so the next tick retries the delete.
      failed++;
      workerMetrics.increment('gc_delete_failures_total');
    }
  }

  const expiredCount = deletedIds.length;
  if (deletedIds.length > 0) {
    // Bind an IN list: a JS array interpolation becomes a row tuple, so
    // `= any(${ids}::uuid[])` always raises 42846.
    const idList = sql.join(
      deletedIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    await workerTenantTransaction(db, tenantId, 'maintenance:gc_files', (tx) =>
      tx.execute(sql`
        update files
        set status = 'expired', updated_at = now()
        where tenant_id = ${tenantId}::uuid and id in (${idList}) and status = 'pending'
      `),
    );
  }

  return {
    expiredCount,
    deletedCount: expiredCount,
    failedCount: failed,
    durationMs: Date.now() - start,
  };
}

/**
 * Sweep every tenant with expired uploads.
 *
 * `platform_worker` has no rights on `files` (0025), so the tenant list comes
 * from the SECURITY DEFINER helper and each tenant's unit runs as
 * `platform_app` inside a tenant transaction. Counters are summed.
 */
export async function gcFiles(
  db: DatabaseHandle,
  globalDb: DatabaseHandle,
  s3: { deleteObject(key: string): Promise<void> },
  options: GcFilesOptions = {},
): Promise<GcFilesResult> {
  const start = Date.now();
  const now = options.now ?? new Date();
  const tenantOptions: GcFilesOptions = {
    ...(options.batchSize === undefined ? {} : { batchSize: options.batchSize }),
    now,
    ...(options.signal ? { signal: options.signal } : {}),
  };

  let expiredCount = 0;
  let deletedCount = 0;
  let failedCount = 0;
  for (const tenantId of await dueTenantIds(globalDb, 'gc_files')) {
    if (options.signal?.aborted) break;
    const result = await gcTenantFiles(db, tenantId, s3, tenantOptions);
    expiredCount += result.expiredCount;
    deletedCount += result.deletedCount;
    failedCount += result.failedCount;
  }

  return { expiredCount, deletedCount, failedCount, durationMs: Date.now() - start };
}

export async function gcFilesUntilEmpty(
  db: DatabaseHandle,
  globalDb: DatabaseHandle,
  s3: { deleteObject(key: string): Promise<void> },
  options: { batchSize?: number; maxBatches?: number } = {},
): Promise<GcFilesResult> {
  const maxBatches = options.maxBatches ?? 10;
  let totalExpired = 0;
  let totalDeleted = 0;
  let totalFailed = 0;
  const start = Date.now();
  for (let i = 0; i < maxBatches; i++) {
    const r = await gcFiles(
      db,
      globalDb,
      s3,
      options.batchSize !== undefined ? { batchSize: options.batchSize } : {},
    );
    totalExpired += r.expiredCount;
    totalDeleted += r.deletedCount;
    totalFailed += r.failedCount;
    if (r.expiredCount === 0) break;
  }
  return {
    expiredCount: totalExpired,
    deletedCount: totalDeleted,
    failedCount: totalFailed,
    durationMs: Date.now() - start,
  };
}
