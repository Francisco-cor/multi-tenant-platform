import { randomUUID } from 'node:crypto';
import { sql } from '@platform/db';
import type { DatabaseHandle } from '@platform/db';
import { createLogger } from '@platform/observability';
import { workerTenantTransaction } from './tenant-db.js';
import { workerMetrics } from './worker-metrics.js';

const logger = createLogger({ service: 'worker' });

/**
 * Dedupe via `processed_jobs` table.
 * - Claim a job atomically with a short lease before processing.
 * - Completed rows return the cached result; abandoned leases can be reclaimed.
 * - Successful processing marks the same row completed; failures release the claim.
 * - All operations are tenant-scoped via withTenantTransaction wrapper or direct sql with tenant_id filter.
 *
 * The jobId is deterministic per outbox event. Duplicate outbox publishes
 * (e.g. relay retry) map to the same jobId and produce one effect.
 *
 * jsonb columns are read back as `::text` on purpose: postgres.js already parses
 * jsonb into JS values, so `JSON.parse(row.result)` would throw.
 */

/** The lease belongs to another worker: this worker must not report success. */
export class JobLeaseLostError extends Error {
  constructor() {
    super('job_lease_lost');
    this.name = 'JobLeaseLostError';
  }
}

/** Another worker holds an unexpired lease for the same job id. */
export class JobInProgressError extends Error {
  constructor() {
    super('job_in_progress');
    this.name = 'JobInProgressError';
  }
}

export const JOB_LEASE_DURATION_MS = 5 * 60 * 1000;
export const JOB_LEASE_RENEWAL_MS = 60 * 1000;
/** Renewal failures tolerated before an ownership read may declare loss (F7). */
export const JOB_LEASE_MAX_CONSECUTIVE_FAILURES = 3;

interface OwnedLease {
  jobId: string;
  tenantId: string;
  leaseToken: string;
}

/** Leases claimed by this process, released on shutdown before the DB closes (F6). */
const ownedLeases = new Map<string, OwnedLease>();

function leaseKey(lease: { jobId: string; tenantId: string }): string {
  return `${lease.tenantId}:${lease.jobId}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function decodeJsonbResult(value: string | null): unknown {
  if (value === null) return undefined;
  return JSON.parse(value);
}

export async function isProcessed(
  db: DatabaseHandle,
  jobId: string,
  tenantId: string,
): Promise<{ hit: boolean; result?: unknown }> {
  const rows = await workerTenantTransaction(db, tenantId, `dedup:${jobId}`, (tx) =>
    tx.execute<{ result: string | null }>(sql`
      select result::text as result from processed_jobs where job_id = ${jobId} and tenant_id = ${tenantId}::uuid and status='completed' limit 1
    `),
  );
  const row = rows[0];
  if (!row) return { hit: false };
  return { hit: true, result: decodeJsonbResult(row.result) };
}

/**
 * Complete the job under the current lease. Throws {@link JobLeaseLostError}
 * when the lease was taken over (0 rows affected) so the caller never reports a
 * duplicate side effect as success.
 */
export async function markProcessed(
  db: DatabaseHandle,
  input: { jobId: string; tenantId: string; leaseToken: string; result?: unknown },
): Promise<void> {
  const resultStr = input.result !== undefined ? JSON.stringify(input.result) : null;
  const updated = await workerTenantTransaction(db, input.tenantId, `dedup:${input.jobId}`, (tx) =>
    tx.execute<{ id: string }>(sql`
      update processed_jobs
      set status='completed', result=${resultStr}::jsonb, processed_at=now(), lease_until=null, lease_token=null
      where job_id=${input.jobId}
        and tenant_id=${input.tenantId}::uuid
        and status='processing'
        and lease_token=${input.leaseToken}
      returning job_id as id
    `),
  );
  if (updated.length === 0) throw new JobLeaseLostError();
}

/** Extend the lease. Returns false when the lease is no longer owned. */
export async function renewJobLease(
  db: DatabaseHandle,
  input: { jobId: string; tenantId: string; leaseToken: string; durationMs?: number },
): Promise<boolean> {
  const durationMs = input.durationMs ?? JOB_LEASE_DURATION_MS;
  const renewed = await workerTenantTransaction(db, input.tenantId, `dedup:${input.jobId}`, (tx) =>
    tx.execute<{ id: string }>(sql`
      update processed_jobs
      set lease_until=now() + (${durationMs}::text || ' milliseconds')::interval
      where job_id=${input.jobId}
        and tenant_id=${input.tenantId}::uuid
        and status='processing'
        and lease_token=${input.leaseToken}
      returning job_id as id
    `),
  );
  return renewed.length > 0;
}

/** Ownership read used before declaring a lease lost (F7). */
export async function isJobLeaseOwned(
  db: DatabaseHandle,
  input: { jobId: string; tenantId: string; leaseToken: string },
): Promise<boolean> {
  const rows = await workerTenantTransaction(db, input.tenantId, `dedup:${input.jobId}`, (tx) =>
    tx.execute<{ id: string }>(sql`
      select job_id as id from processed_jobs
      where job_id=${input.jobId}
        and tenant_id=${input.tenantId}::uuid
        and status='processing'
        and lease_token=${input.leaseToken}
      limit 1
    `),
  );
  return rows.length > 0;
}

export interface LeaseHeartbeat {
  lost: () => boolean;
  stop: () => Promise<void>;
}

/**
 * Renew a job lease while a long handler runs. Losing the lease is reported via
 * `lost()` and a metric; the handler is not aborted because it may already have
 * performed an external effect.
 *
 * A single transient renewal error must not discard a successful handler
 * result, so loss is declared only after N consecutive failures *and* an
 * ownership read confirms another worker owns the row (F7).
 */
export function startJobLeaseHeartbeat(
  db: DatabaseHandle,
  input: { jobId: string; tenantId: string; leaseToken: string },
  options: {
    renewalMs?: number;
    durationMs?: number;
    maxConsecutiveFailures?: number;
  } = {},
): LeaseHeartbeat {
  let lost = false;
  let active = true;
  let consecutiveFailures = 0;
  let inFlight: Promise<void> = Promise.resolve();
  const renewalMs = options.renewalMs ?? JOB_LEASE_RENEWAL_MS;
  const maxConsecutiveFailures =
    options.maxConsecutiveFailures ?? JOB_LEASE_MAX_CONSECUTIVE_FAILURES;

  const confirmLost = async (): Promise<void> => {
    try {
      if (await isJobLeaseOwned(db, input)) {
        // Still ours: the renewal failure was transient.
        consecutiveFailures = 0;
        return;
      }
    } catch {
      // Cannot read ownership: treat as transient rather than discarding work.
      return;
    }
    if (lost) return;
    lost = true;
    workerMetrics.increment('job_lease_lost_total');
  };

  const renew = async (): Promise<void> => {
    if (!active || lost) return;
    let renewed = false;
    try {
      renewed = await renewJobLease(db, {
        ...input,
        ...(options.durationMs !== undefined ? { durationMs: options.durationMs } : {}),
      });
    } catch {
      renewed = false;
    }
    if (renewed) {
      consecutiveFailures = 0;
      return;
    }
    consecutiveFailures += 1;
    if (consecutiveFailures >= maxConsecutiveFailures) await confirmLost();
  };

  const timer = setInterval(() => {
    if (!active) return;
    inFlight = inFlight.then(renew, renew);
  }, renewalMs);
  timer.unref?.();

  return {
    lost: () => lost,
    stop: async () => {
      active = false;
      clearInterval(timer);
      await inFlight;
    },
  };
}

type ClaimOutcome =
  | { status: 'claimed'; leaseToken: string }
  | { status: 'completed'; result: unknown }
  | { status: 'in_progress' };

async function claimJob(
  db: DatabaseHandle,
  input: { jobId: string; tenantId: string; queue: string },
): Promise<ClaimOutcome> {
  const leaseToken = randomUUID();
  return workerTenantTransaction(db, input.tenantId, `dedup:${input.jobId}`, async (tx) => {
    const inserted = await tx.execute<{ status: string }>(sql`
      insert into processed_jobs (job_id, tenant_id, queue, status, lease_until, lease_token)
      values (${input.jobId}, ${input.tenantId}::uuid, ${input.queue}, 'processing', now() + (${JOB_LEASE_DURATION_MS}::text || ' milliseconds')::interval, ${leaseToken})
      on conflict (job_id) do nothing
      returning status
    `);
    if (inserted.length > 0) return { status: 'claimed', leaseToken };

    const reclaimed = await tx.execute<{ status: string }>(sql`
      update processed_jobs
      set lease_until=now() + (${JOB_LEASE_DURATION_MS}::text || ' milliseconds')::interval, lease_token=${leaseToken}
      where job_id=${input.jobId}
        and tenant_id=${input.tenantId}::uuid
        and status='processing'
        and lease_until <= now()
      returning status
    `);
    if (reclaimed.length > 0) {
      workerMetrics.increment('job_lease_renewals_total');
      return { status: 'claimed', leaseToken };
    }

    const existing = await tx.execute<{ status: string; result: string | null }>(sql`
      select status, result::text as result
      from processed_jobs
      where job_id=${input.jobId} and tenant_id=${input.tenantId}::uuid
      limit 1
    `);
    const row = existing[0];
    if (!row) return { status: 'in_progress' };
    if (row.status === 'processing') return { status: 'in_progress' };
    return { status: 'completed', result: decodeJsonbResult(row.result) };
  });
}

async function releaseJob(
  db: DatabaseHandle,
  input: { jobId: string; tenantId: string; leaseToken: string },
): Promise<void> {
  await workerTenantTransaction(db, input.tenantId, `dedup:${input.jobId}`, (tx) =>
    tx.execute(sql`
      delete from processed_jobs
      where job_id=${input.jobId}
        and tenant_id=${input.tenantId}::uuid
        and status='processing'
        and lease_token=${input.leaseToken}
    `),
  );
}

/**
 * Best-effort release of every lease this process still owns. Called during
 * shutdown before the database closes so a fast retry (e.g. BullMQ stalled-job
 * re-delivery) does not see `job_in_progress` for the rest of the lease (F6).
 */
export async function releaseOwnedJobs(db: DatabaseHandle): Promise<number> {
  const leases = [...ownedLeases.values()];
  let released = 0;
  await Promise.all(
    leases.map(async (lease) => {
      try {
        await releaseJob(db, lease);
        ownedLeases.delete(leaseKey(lease));
        released += 1;
      } catch (error) {
        workerMetrics.increment('job_release_failures_total');
        logger.error(
          {
            jobId: lease.jobId,
            tenantHash: lease.tenantId.slice(0, 8),
            error: errorMessage(error),
          },
          'job_lease_release_failed',
        );
      }
    }),
  );
  return released;
}

export interface WithDedupOptions {
  leaseRenewalMs?: number;
  onLeaseLost?: (jobId: string) => void;
  /**
   * Return true when the failed attempt still owns the work (e.g. a handler
   * that ignored the abort signal). The claim is then left for the lease to
   * expire instead of being released while that handler may still run.
   */
  keepLeaseOnError?: (error: unknown) => boolean;
}

/**
 * Higher-level helper: executes `fn` only if not already processed.
 * Returns { deduped: true, result } if already processed, else { deduped: false, result: fn() }.
 *
 * The claim is only released after `fn` has settled (the caller is responsible
 * for making `fn` settle when a job times out).
 */
export async function withDedup<T>(
  db: DatabaseHandle,
  input: { jobId: string; tenantId: string; queue: string },
  fn: () => Promise<T>,
  options: WithDedupOptions = {},
): Promise<{ deduped: boolean; result: T }> {
  const claim = await claimJob(db, input);
  if (claim.status === 'in_progress') throw new JobInProgressError();
  if (claim.status === 'completed') return { deduped: true, result: claim.result as T };

  const leaseToken = claim.leaseToken;
  const lease: OwnedLease = { jobId: input.jobId, tenantId: input.tenantId, leaseToken };
  ownedLeases.set(leaseKey(lease), lease);
  const heartbeat = startJobLeaseHeartbeat(
    db,
    { ...input, leaseToken },
    options.leaseRenewalMs !== undefined ? { renewalMs: options.leaseRenewalMs } : {},
  );
  try {
    const result = await fn();
    if (heartbeat.lost()) {
      options.onLeaseLost?.(input.jobId);
      throw new JobLeaseLostError();
    }
    await markProcessed(db, { ...input, leaseToken, result });
    return { deduped: false, result };
  } catch (error) {
    // A lost lease owns this row now: deleting it would release the new owner's claim.
    // A handler that ignored its abort signal also still owns the row (B-08).
    const keepLease =
      error instanceof JobLeaseLostError || options.keepLeaseOnError?.(error) === true;
    if (!keepLease && !heartbeat.lost()) {
      await releaseJob(db, lease).catch((releaseError: unknown) => {
        workerMetrics.increment('job_release_failures_total');
        logger.error(
          {
            jobId: input.jobId,
            queue: input.queue,
            tenantHash: input.tenantId.slice(0, 8),
            error: errorMessage(releaseError),
          },
          'job_release_failed',
        );
      });
    }
    throw error;
  } finally {
    ownedLeases.delete(leaseKey(lease));
    await heartbeat.stop();
  }
}
