import { createLogger } from '@platform/observability';
import { GLOBAL_MAINTENANCE_TENANT_ID, type JobPayload, type QueueFactory } from './queues.js';
import { workerMetrics } from './worker-metrics.js';

const logger = createLogger({ service: 'worker' });

export const MAINTENANCE_INTERVALS_MS = {
  expire_reservations: 60_000,
  deliver_pending_webhooks: 15_000,
  reconcile_payments: 60_000,
  gc_files: 5 * 60_000,
  redrive_dead_letter: 60 * 60_000,
} as const;

export type MaintenanceTask = keyof typeof MAINTENANCE_INTERVALS_MS;

/** Failed windows are replaced at most this many times within the same window. */
export const MAINTENANCE_RETRY_LIMIT = 3;

export interface MaintenanceSchedulerOptions {
  intervalsMs?: Partial<Record<MaintenanceTask, number>>;
  paymentProviderConfigured?: boolean;
  now?: () => number;
  startImmediately?: boolean;
  /** Heartbeat for readiness; `ok` is false when enqueueing failed (P2-6). */
  onTick?: ((ok: boolean) => void) | undefined;
}

export interface MaintenanceScheduler {
  runNow(): Promise<void>;
  stop(): void;
}

function maintenancePayload(task: MaintenanceTask, window: number): JobPayload {
  return {
    tenantId: GLOBAL_MAINTENANCE_TENANT_ID,
    aggregateId: `maintenance:${task}`,
    aggregateType: 'maintenance',
    eventType: `maintenance.${task}`,
    eventId: `maintenance:${task}:${window}`,
    scope: 'global',
    payload: { task, window },
  };
}

function maintenanceJobId(task: MaintenanceTask, window: number, generation: number): string {
  const base = `maintenance-${task}-${window}`;
  return generation === 0 ? base : `${base}-r${generation}`;
}

function retryGeneration(
  task: MaintenanceTask,
  window: number,
  jobId: string,
): number {
  const suffix = jobId.slice(`maintenance-${task}-${window}`.length);
  const match = /^-r(\d+)$/u.exec(suffix);
  return match ? Number(match[1]) : 0;
}

/**
 * Enqueues one deterministic BullMQ job per maintenance task and time window.
 * The job id is shared by all worker replicas, so the queue is the distributed
 * scheduler while the jobs themselves retain FOR UPDATE/SKIP LOCKED safety.
 *
 * Job-id dedupe alone suppresses work when a failed job keeps occupying the id
 * (F4). A failed window is therefore replaced by the next deterministic
 * generation id (`-r1`, `-r2`, ...), which all replicas compute identically.
 */
export function startMaintenanceScheduler(
  queueFactory: QueueFactory,
  options: MaintenanceSchedulerOptions = {},
): MaintenanceScheduler {
  const now = options.now ?? Date.now;
  const intervals = { ...MAINTENANCE_INTERVALS_MS, ...options.intervalsMs };
  const timers: NodeJS.Timeout[] = [];
  const reportedFailures = new Set<string>();
  const reportedExhausted = new Set<string>();
  let stopped = false;
  let running = false;

  const reportFailure = (jobId: string): void => {
    if (reportedFailures.has(jobId)) return;
    reportedFailures.add(jobId);
    workerMetrics.increment('maintenance_task_failed_total');
  };

  const enqueueTask = async (task: MaintenanceTask): Promise<void> => {
    const interval = intervals[task];
    const window = Math.floor(now() / interval);
    const queue = queueFactory.getQueue('generic');
    const payload = maintenancePayload(task, window);
    const attempts = task === 'deliver_pending_webhooks' ? 3 : 5;
    const jobId = maintenanceJobId(task, window, 0);
    const added = await queue.add(payload, { jobId, attempts });
    if (added.accepted) return;

    const baseState = await queue.getJobState?.(jobId);
    // Completed/waiting/active/delayed windows are already owned by someone.
    if (baseState?.state !== 'failed') return;
    reportFailure(jobId);

    // Walk the deterministic retry generations: the first absent id is the
    // retry slot. Leaving the failed jobs in place keeps the base id occupied
    // so a later tick cannot re-enqueue the original window again.
    for (let generation = 1; generation <= MAINTENANCE_RETRY_LIMIT; generation += 1) {
      const retryJobId = maintenanceJobId(task, window, generation);
      const state = await queue.getJobState?.(retryJobId);
      if (state === null || state === undefined) {
        const retried = await queue.add(payload, { jobId: retryJobId, attempts });
        if (retried.accepted) {
          logger.warn({ task, window, jobId: retryJobId }, 'maintenance_window_retried');
        }
        return;
      }
      if (state.state !== 'failed') return;
      reportFailure(retryJobId);
      if (generation === MAINTENANCE_RETRY_LIMIT && !reportedExhausted.has(jobId)) {
        reportedExhausted.add(jobId);
        logger.error(
          { task, window, jobId: retryJobId, attempts: MAINTENANCE_RETRY_LIMIT },
          'maintenance_window_exhausted',
        );
      }
    }
  };

  const runNow = async (): Promise<void> => {
    if (stopped || running) return;
    running = true;
    let ok = false;
    try {
      const tasks = (Object.keys(intervals) as MaintenanceTask[]).filter(
        (task) => task !== 'reconcile_payments' || options.paymentProviderConfigured === true,
      );
      await Promise.all(
        tasks.map(async (task) => {
          try {
            await enqueueTask(task);
          } catch (error) {
            workerMetrics.increment('maintenance_enqueue_failures_total');
            logger.error(
              {
                task,
                error: error instanceof Error ? error.message : String(error),
              },
              'maintenance_enqueue_failed',
            );
            throw error;
          }
        }),
      );
      ok = true;
    } catch (error) {
      logger.error(
        { error: error instanceof Error ? error.message : String(error) },
        'maintenance_schedule_failed',
      );
    } finally {
      options.onTick?.(ok);
      running = false;
    }
  };

  if (options.startImmediately !== false) void runNow();
  const smallestInterval = Math.min(...Object.values(intervals));
  const timer = setInterval(() => void runNow(), smallestInterval);
  timer.unref?.();
  timers.push(timer);

  return {
    runNow,
    stop() {
      if (stopped) return;
      stopped = true;
      for (const currentTimer of timers) clearInterval(currentTimer);
    },
  };
}
