import { sql, nextAttemptDelayMs } from '@platform/db';
import type { DatabaseExecutor, DatabaseHandle } from '@platform/db';
import {
  deterministicJobId,
  getQueueForAggregate,
  type QueueFactory,
  type JobPayload,
} from '../queues.js';
import { metrics } from '@platform/observability';
import { workerMetrics } from '../worker-metrics.js';

/** Outbox events are only dead-lettered once they are old *and* repeatedly failing. */
export const OUTBOX_DEAD_LETTER_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const OUTBOX_DEAD_LETTER_MIN_ATTEMPTS = 5;
/** Poison events are quarantined at this attempt count even when younger than the age rule. */
export const OUTBOX_DEAD_LETTER_MAX_ATTEMPTS = 25;
/** Rows published per transaction. Small enough to keep the row lock bounded. */
export const OUTBOX_CHUNK_SIZE = 10;
/**
 * Redrive generations allowed per dead-letter event. Each redrive resets the
 * attempt budget, so without a cap an operator loop (or the hourly maintenance
 * task) turns a poison event into permanent retry traffic (B-40).
 */
export const OUTBOX_REDRIVE_MAX_REPLAYS = 3;
/** `last_error` grows on every redrive; keep the marker bounded (B-40). */
export const OUTBOX_REDRIVE_LAST_ERROR_MAX_LENGTH = 500;

export interface OutboxRelayOptions {
  batchSize?: number | undefined;
  queueFactory: QueueFactory;
  /** Max events resolved per run; work is chunked into small transactions. */
  chunkSize?: number | undefined;
  /** App clock fallback; event age normally comes from the database (F14). */
  now?: (() => Date) | undefined;
}

export interface OutboxRelayResult {
  claimed: number;
  published: number;
  failed: number;
  deadLettered: number;
  durationMs: number;
}

async function globalTransaction<T>(
  db: DatabaseHandle,
  callback: (tx: DatabaseExecutor) => Promise<T>,
): Promise<T> {
  return db.db.transaction(async (tx) => {
    if (db.role) await tx.execute(sql.raw(`set local role "${db.role}"`));
    return callback(tx);
  });
}

interface OutboxRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  payload_version: number;
  payload: unknown;
  attempts: number;
  correlation_id: string | null;
  created_at: string;
  /** Age in milliseconds computed by the database clock (F14). */
  age_ms?: number | string | null;
}

function decodePayload(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return JSON.parse(value);
}

/**
 * The DLQ stores the job payload so an operator replay can reproduce the
 * event. A malformed payload must not make the dead-letter write itself fail,
 * so it falls back to the raw text (F2/F1).
 */
function decodePayloadForDlq(value: unknown): unknown {
  if (value === null || value === undefined) return {};
  try {
    return decodePayload(value);
  } catch {
    return value;
  }
}

export function buildOutboxDlqPayload(ev: OutboxRow): JobPayload {
  return {
    tenantId: ev.tenant_id,
    aggregateId: ev.aggregate_id,
    aggregateType: ev.aggregate_type,
    eventType: ev.event_type,
    eventId: ev.id,
    payloadVersion: ev.payload_version,
    ...(ev.correlation_id ? { correlationId: ev.correlation_id } : {}),
    payload: decodePayloadForDlq(ev.payload),
  };
}

/**
 * Poll `outbox_events` and publish to BullMQ.
 *
 * - One small chunk per transaction, published while the rows are locked, so a
 *   slow/duplicated relay cannot publish the same event twice (P2-7).
 * - Payload decoding happens inside the per-event `try`, so one poison event is
 *   isolated instead of failing the whole batch.
 * - Failures retry with capped jittered backoff; an event is dead-lettered once
 *   it has at least {@link OUTBOX_DEAD_LETTER_MIN_ATTEMPTS} attempts and is
 *   older than {@link OUTBOX_DEAD_LETTER_MAX_AGE_MS} (measured by the database
 *   clock), or at the {@link OUTBOX_DEAD_LETTER_MAX_ATTEMPTS} hard cap so a
 *   poison event cannot retry for a full day (P1-3, F13/F14).
 */
export async function runOutboxRelayOnce(
  db: DatabaseHandle,
  options: OutboxRelayOptions,
): Promise<OutboxRelayResult> {
  const batchSize = options.batchSize ?? 100;
  const chunkSize = Math.max(1, Math.min(options.chunkSize ?? OUTBOX_CHUNK_SIZE, batchSize));
  const now = options.now?.() ?? new Date();
  const start = Date.now();
  const totals = { claimed: 0, published: 0, failed: 0, deadLettered: 0 };

  while (totals.claimed < batchSize) {
    const chunk = await publishChunk(db, options, chunkSize, now);
    if (chunk.claimed === 0) break;
    totals.claimed += chunk.claimed;
    totals.published += chunk.published;
    totals.failed += chunk.failed;
    totals.deadLettered += chunk.deadLettered;
    if (chunk.claimed < chunkSize) break;
  }

  return { ...totals, durationMs: Date.now() - start };
}

async function publishChunk(
  db: DatabaseHandle,
  options: OutboxRelayOptions,
  chunkSize: number,
  now: Date,
): Promise<Omit<OutboxRelayResult, 'durationMs'>> {
  return globalTransaction(db, async (tx) => {
    const rows = await tx.execute<OutboxRow>(sql`
      select id, tenant_id, aggregate_type, aggregate_id, event_type, payload_version,
             payload::text as payload, attempts, correlation_id, created_at,
             (extract(epoch from (now() - created_at)) * 1000)::bigint as age_ms
      from outbox_events
      where (
        (status = 'pending' and next_attempt_at <= now())
        or (status = 'claimed' and updated_at <= now() - interval '5 minutes')
      )
      order by created_at
      limit ${chunkSize}
      for update skip locked
    `);
    if (rows.length === 0) return { claimed: 0, published: 0, failed: 0, deadLettered: 0 };

    let published = 0;
    let failed = 0;
    let deadLettered = 0;

    for (const ev of rows) {
      const jobId = deterministicJobId(ev.tenant_id, ev.aggregate_id, ev.event_type, ev.id);
      let queueName: ReturnType<typeof getQueueForAggregate> | null = null;
      try {
        queueName = getQueueForAggregate(ev.aggregate_type);
        const queue = options.queueFactory.getQueue(queueName);
        const payload: JobPayload = {
          tenantId: ev.tenant_id,
          aggregateId: ev.aggregate_id,
          aggregateType: ev.aggregate_type,
          eventType: ev.event_type,
          eventId: ev.id,
          payloadVersion: ev.payload_version,
          ...(ev.correlation_id ? { correlationId: ev.correlation_id } : {}),
          payload: ev.payload === null ? {} : decodePayload(ev.payload),
        };

        const added = await queue.add(payload, { jobId });
        if (!added.accepted) {
          if (added.state === 'failed') {
            // "Already enqueued" is not "will be executed": a job that exhausted
            // its attempts is terminal and keeps the id for 24 h. Re-queue it
            // (fresh attempt budget) instead of marking the event done, which
            // silently lost the work with no DLQ row and no metric (B-05).
            const requeued = (await queue.retryFailed?.(jobId)) ?? false;
            if (!requeued) {
              // The adapter could not move the failed job; fall through to the
              // retry/dead-letter path instead of claiming the event is done.
              throw new Error(`outbox_job_failed:${jobId}`);
            }
            workerMetrics.increment('outbox_failed_job_requeued_total');
          } else if (added.state === 'unknown') {
            // State could not be read: fail closed and let the event retry.
            throw new Error(`outbox_job_state_unknown:${jobId}`);
          } else {
            // waiting/active/delayed/completed: the work is owned or already
            // done, so count the duplicate without re-running a completed job.
            workerMetrics.increment('outbox_publish_duplicates_total');
          }
        }
        await tx.execute(sql`
          update outbox_events
          set status = 'done', published_at = now(), updated_at = now()
          where id = ${ev.id}::uuid
        `);
        published++;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        workerMetrics.increment('outbox_publish_failures_total');
        failed++;
        const attempts = ev.attempts + 1;
        const ageMs =
          ev.age_ms === undefined || ev.age_ms === null
            ? now.getTime() - new Date(ev.created_at).getTime()
            : Number(ev.age_ms);
        const hardCapReached = attempts >= OUTBOX_DEAD_LETTER_MAX_ATTEMPTS;
        const shouldDeadLetter =
          hardCapReached ||
          (attempts >= OUTBOX_DEAD_LETTER_MIN_ATTEMPTS && ageMs >= OUTBOX_DEAD_LETTER_MAX_AGE_MS);

        // DLQ/retry bookkeeping is best effort: a failed write must not roll
        // back events already published to Redis, and the event itself stays
        // retryable. The savepoint keeps the outer transaction usable (F1).
        let bookkeepingApplied = false;
        try {
          await tx.execute(sql.raw('savepoint outbox_bookkeeping'));
          if (shouldDeadLetter) {
            const resolvedQueue = queueName ?? 'generic';
            // Migration 0018's partial unique index keys only pending rows, so
            // this arbiter matches it exactly and a replayed row never fails
            // the insert. The update guard keeps a concurrent non-pending row
            // untouched (F3).
            await tx.execute(sql`
              insert into dlq_jobs (job_id, tenant_id, queue, payload, cause, attempts, correlation_id)
              values (${jobId}, ${ev.tenant_id}::uuid, ${resolvedQueue}, ${JSON.stringify(buildOutboxDlqPayload(ev))}::jsonb, ${message}, ${attempts}, ${ev.correlation_id})
              on conflict (job_id) where status='pending' do update
              set payload=excluded.payload,
                  cause=excluded.cause,
                  attempts=greatest(dlq_jobs.attempts, excluded.attempts),
                  correlation_id=coalesce(excluded.correlation_id, dlq_jobs.correlation_id),
                  updated_at=now()
              where dlq_jobs.status='pending'
            `);
            await tx.execute(sql`
              update outbox_events
              set status = 'dead_letter', last_error = ${message}, attempts = ${attempts}, updated_at = now()
              where id = ${ev.id}::uuid
            `);
          } else {
            const nextDelay = nextAttemptDelayMs(ev.attempts, 1000, 60000, 0.2);
            await tx.execute(sql`
              update outbox_events
              set status = 'pending', last_error = ${message}, attempts = ${attempts},
                  next_attempt_at = now() + (${String(nextDelay)}::text || ' ms')::interval,
                  updated_at = now()
              where id = ${ev.id}::uuid
            `);
          }
          bookkeepingApplied = true;
        } catch (bookkeepingError) {
          await tx
            .execute(sql.raw('rollback to savepoint outbox_bookkeeping'))
            .catch(() => undefined);
          const bookkeepingMessage =
            bookkeepingError instanceof Error ? bookkeepingError.message : String(bookkeepingError);
          console.error(
            JSON.stringify({
              event: 'outbox_relay_bookkeeping_error',
              eventId: ev.id,
              deadLetter: shouldDeadLetter,
              error: bookkeepingMessage,
            }),
          );
        }

        if (bookkeepingApplied && shouldDeadLetter) {
          metrics.recordFinalFailure(queueName ?? 'generic');
          workerMetrics.increment('outbox_dead_letter_total');
          if (hardCapReached) workerMetrics.increment('outbox_event_stuck_total');
          deadLettered++;
        }
      }
    }

    return { claimed: rows.length, published, failed, deadLettered };
  });
}

export interface RedriveOptions {
  limit?: number;
  /** Only re-drive events older than this (default: none). */
  olderThanMs?: number;
  /** Restrict to one tenant (operator action). */
  tenantId?: string;
  now?: Date;
  /** Redrive generations allowed per event (default {@link OUTBOX_REDRIVE_MAX_REPLAYS}). */
  maxReplays?: number;
}

export interface RedriveResult {
  redriven: number;
  ids: string[];
}

/**
 * Operator/maintenance re-drive: flip `dead_letter` events back to `pending`,
 * reset attempts and mark the matching DLQ rows replayed. Audited through the
 * metrics package plus the per-row `last_error` marker.
 *
 * Each event is bounded by the replay count of its DLQ row: after
 * {@link OUTBOX_REDRIVE_MAX_REPLAYS} generations it is no longer selected, so a
 * poison event cannot loop forever. The join uses the event id stored in the
 * DLQ payload, which both DLQ writers (`buildOutboxDlqPayload` and the job
 * processor) always populate.
 */
export async function redriveDeadLetterEvents(
  db: DatabaseHandle,
  options: RedriveOptions = {},
): Promise<RedriveResult> {
  const limit = Math.max(1, Math.min(options.limit ?? 100, 1000));
  const maxReplays = Math.max(1, Math.trunc(options.maxReplays ?? OUTBOX_REDRIVE_MAX_REPLAYS));
  const now = options.now ?? new Date();
  const olderThan = options.olderThanMs ?? 0;
  const cutoffIso = new Date(now.getTime() - olderThan).toISOString();

  return globalTransaction(db, async (tx) => {
    const rows = await tx.execute<{
      id: string;
      tenant_id: string;
      aggregate_type: string;
      aggregate_id: string;
      event_type: string;
    }>(sql`
      update outbox_events
      set status = 'pending',
          attempts = 0,
          next_attempt_at = now(),
          last_error = left('redrive:' || coalesce(last_error, ''), ${OUTBOX_REDRIVE_LAST_ERROR_MAX_LENGTH}),
          updated_at = now()
      where id in (
        select e.id
        from outbox_events e
        join dlq_jobs d
          on d.tenant_id = e.tenant_id
         and d.status = 'pending'
         and d.payload->>'eventId' = e.id::text
        where e.status = 'dead_letter'
          and d.replay_count < ${maxReplays}
          and e.created_at <= ${cutoffIso}::timestamptz
          ${options.tenantId ? sql`and e.tenant_id = ${options.tenantId}::uuid` : sql``}
        order by e.created_at
        limit ${limit}
        for update of e skip locked
      )
      returning id, tenant_id, aggregate_type, aggregate_id, event_type
    `);
    if (rows.length === 0) return { redriven: 0, ids: [] };

    const jobIds = rows.map((row) =>
      deterministicJobId(row.tenant_id, row.aggregate_id, row.event_type, row.id),
    );
    // Bind an IN list: a JS array interpolation is a row tuple, so
    // `= any(${jobIds}::text[])` raises 42846 on every call.
    const jobIdList = sql.join(
      jobIds.map((jobId) => sql`${jobId}::text`),
      sql`, `,
    );
    await tx.execute(sql`
      update dlq_jobs
      set status = 'replayed', replay_count = replay_count + 1, last_replayed_at = now(),
          updated_at = now()
      where job_id in (${jobIdList}) and status = 'pending'
    `);
    workerMetrics.increment('outbox_redriven_total', rows.length);
    metrics.recordDlqReplay('outbox');
    return { redriven: rows.length, ids: rows.map((row) => row.id) };
  });
}

export class OutboxRelay {
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private running = false;

  constructor(
    private readonly db: DatabaseHandle,
    private readonly queueFactory: QueueFactory,
    private readonly options: {
      batchSize?: number | undefined;
      chunkSize?: number | undefined;
      intervalMs?: number | undefined;
      /** Called after every tick so readiness can track liveness (P2-6). */
      onTick?: ((ok: boolean, error?: string) => void) | undefined;
      now?: (() => Date) | undefined;
    } = {},
  ) {}

  start(intervalMs = this.options.intervalMs ?? 2000): void {
    if (this.timer) return;
    this.stopped = false;
    const loop = async () => {
      if (this.stopped || this.running) return;
      this.running = true;
      let ok = false;
      let message: string | undefined;
      try {
        await runOutboxRelayOnce(this.db, {
          batchSize: this.options.batchSize,
          chunkSize: this.options.chunkSize,
          queueFactory: this.queueFactory,
          now: this.options.now,
        });
        ok = true;
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
        console.error(JSON.stringify({ event: 'outbox_relay_error', error: message }));
      } finally {
        this.options.onTick?.(ok, message);
        this.running = false;
        if (!this.stopped) this.timer = setTimeout(loop, intervalMs);
      }
    };
    // Initial tick
    this.timer = setTimeout(loop, intervalMs);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    // Wait for any in-flight run to finish (max 5s)
    const deadline = Date.now() + 5000;
    while (this.running && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  }

  // For tests / manual trigger
  async tick(): Promise<OutboxRelayResult> {
    return runOutboxRelayOnce(this.db, {
      batchSize: this.options.batchSize,
      chunkSize: this.options.chunkSize,
      queueFactory: this.queueFactory,
      now: this.options.now,
    });
  }
}
