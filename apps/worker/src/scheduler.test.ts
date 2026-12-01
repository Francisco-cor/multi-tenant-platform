import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryQueue, InMemoryQueueFactory } from './queues.js';
import { startMaintenanceScheduler } from './scheduler.js';
import { workerMetrics } from './worker-metrics.js';

const fixedNow = () => 1_800_000_000_000;

beforeEach(() => {
  workerMetrics.reset();
});

describe('maintenance scheduler', () => {
  it('enqueues deterministic global jobs and skips unconfigured payment reconciliation', async () => {
    const factory = new InMemoryQueueFactory();
    const scheduler = startMaintenanceScheduler(factory, {
      startImmediately: false,
      now: fixedNow,
      paymentProviderConfigured: false,
    });

    await scheduler.runNow();
    const jobs = factory.getJobs('generic');
    expect(jobs).toHaveLength(4);
    expect(jobs.map((job) => job.payload.eventType).sort()).toEqual([
      'maintenance.deliver_pending_webhooks',
      'maintenance.expire_reservations',
      'maintenance.gc_files',
      'maintenance.redrive_dead_letter',
    ]);
    expect(jobs.every((job) => job.payload.scope === 'global')).toBe(true);
    expect(new Set(jobs.map((job) => job.jobId)).size).toBe(4);
    scheduler.stop();
  });

  it('only reports a scheduler heartbeat when the tick enqueued (P2-6)', async () => {
    const ticks: boolean[] = [];
    const broken = startMaintenanceScheduler(
      {
        getQueue() {
          throw new Error('redis_down');
        },
        closeAll: async () => undefined,
      },
      { startImmediately: false, onTick: (ok) => ticks.push(ok) },
    );
    await broken.runNow();
    broken.stop();
    expect(ticks).toEqual([false]);
    expect(workerMetrics.getCounter('maintenance_enqueue_failures_total')).toBe(4);

    const healthy = startMaintenanceScheduler(new InMemoryQueueFactory(), {
      startImmediately: false,
      paymentProviderConfigured: false,
      onTick: (ok) => ticks.push(ok),
    });
    await healthy.runNow();
    healthy.stop();
    expect(ticks).toEqual([false, true]);
  });

  it('reports an unsuccessful tick when a maintenance window is found failed (B-38)', async () => {
    const ticks: boolean[] = [];
    const factory = new InMemoryQueueFactory();
    const queue = factory.getQueue('generic') as InMemoryQueue;
    const scheduler = startMaintenanceScheduler(factory, {
      startImmediately: false,
      now: fixedNow,
      paymentProviderConfigured: false,
      onTick: (ok) => ticks.push(ok),
    });

    await scheduler.runNow();
    expect(ticks).toEqual([true]);

    const gc = factory
      .getJobs('generic')
      .find((job) => job.payload.eventType === 'maintenance.gc_files');
    expect(gc).toBeDefined();
    expect(queue.markFailed(gc!.jobId)).toBe(true);

    // Enqueueing the retry generation succeeds, but readiness must not treat
    // this as a healthy maintenance tick.
    await scheduler.runNow();
    expect(ticks).toEqual([true, false]);
    scheduler.stop();
  });

  it('replaces a failed window with a fresh deterministic id and stops at the retry limit (F4)', async () => {
    const factory = new InMemoryQueueFactory();
    const queue = factory.getQueue('generic') as InMemoryQueue;
    const scheduler = startMaintenanceScheduler(factory, {
      startImmediately: false,
      now: fixedNow,
      paymentProviderConfigured: false,
    });
    const gc = () =>
      factory.getJobs('generic').filter((job) => job.payload.eventType === 'maintenance.gc_files');

    await scheduler.runNow();
    const original = gc()[0];
    expect(original).toBeDefined();
    expect(queue.markFailed(original!.jobId)).toBe(true);

    await scheduler.runNow();
    expect(gc().map((job) => job.jobId)).toEqual([original!.jobId, `${original!.jobId}-r1`]);
    expect(workerMetrics.getCounter('maintenance_task_failed_total')).toBe(1);

    // A waiting retry already owns the window: no duplicate enqueue.
    await scheduler.runNow();
    expect(gc()).toHaveLength(2);

    // Each failed retry advances the deterministic generation.
    expect(queue.markFailed(`${original!.jobId}-r1`)).toBe(true);
    await scheduler.runNow();
    expect(queue.markFailed(`${original!.jobId}-r2`)).toBe(true);
    await scheduler.runNow();
    expect(gc().map((job) => job.jobId)).toEqual([
      original!.jobId,
      `${original!.jobId}-r1`,
      `${original!.jobId}-r2`,
      `${original!.jobId}-r3`,
    ]);
    expect(workerMetrics.getCounter('maintenance_task_failed_total')).toBe(3);

    // The retry limit is enforced: no -r4 is enqueued for the same window.
    expect(queue.markFailed(`${original!.jobId}-r3`)).toBe(true);
    await scheduler.runNow();
    expect(gc()).toHaveLength(4);
    expect(workerMetrics.getCounter('maintenance_task_failed_total')).toBe(4);
    scheduler.stop();
  });
});
