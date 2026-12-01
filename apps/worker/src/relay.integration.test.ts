import { randomUUID } from 'node:crypto';
import { createAdminDatabase, createDatabase, sql, type DatabaseHandle } from '@platform/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBullMqFactory, deterministicJobId, type QueueFactory } from './queues.js';
import { runOutboxRelayOnce } from './relay/outboxRelay.js';
import { workerMetrics } from './worker-metrics.js';

const enabled =
  process.env.RUN_WORKER_INTEGRATION === '1' &&
  Boolean(process.env.DATABASE_URL) &&
  Boolean(process.env.REDIS_URL);
const suite = enabled ? describe : describe.skip;

/** Redis DB used by this suite only, so other workers cannot consume its jobs. */
function isolatedRedisUrl(): string {
  const configured = process.env.REDIS_URL;
  if (!configured) throw new Error('REDIS_URL is required');
  const url = new URL(configured);
  url.pathname = '/10';
  return url.toString();
}

/**
 * B-05 on the real (BullMQ, Redis, platform_worker) tuple: an outbox event whose
 * deterministic job is stuck in `failed` must be re-queued, not marked done.
 */
suite('outbox relay with a real BullMQ failed job (B-05)', () => {
  let admin: DatabaseHandle;
  let relayDatabase: DatabaseHandle;
  let queueFactory: QueueFactory | null = null;
  let rawQueue: import('bullmq').Queue | null = null;
  let redisUrl = '';
  const tenantId = randomUUID();
  const eventId = randomUUID();
  const aggregateId = randomUUID();
  const jobId = deterministicJobId(tenantId, aggregateId, 'order.created', eventId);
  const payload = {
    tenantId,
    aggregateId,
    aggregateType: 'order',
    eventType: 'order.created',
    eventId,
    payload: { orderId: aggregateId },
  };

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error('DATABASE_URL is required');
    redisUrl = isolatedRedisUrl();
    admin = createAdminDatabase(databaseUrl, { maxConnections: 2 });
    relayDatabase = createDatabase(databaseUrl, { role: 'platform_worker', maxConnections: 2 });
    await admin.db.execute(sql`
      insert into organizations (id, slug, name)
      values (${tenantId}::uuid, ${`relay-failed-${tenantId}`}, 'Relay Failed Job')
    `);
    await admin.db.execute(sql`
      insert into outbox_events
        (id, tenant_id, aggregate_type, aggregate_id, event_type, payload, status)
      values (${eventId}::uuid, ${tenantId}::uuid, 'order', ${aggregateId}::uuid,
              'order.created', ${JSON.stringify(payload.payload)}::jsonb, 'pending')
    `);

    // Produce the terminal state the old relay mistook for "published".
    const { Queue, Worker } = await import('bullmq');
    rawQueue = new Queue('orders', { connection: { url: redisUrl } });
    const failureWorker = new Worker(
      'orders',
      async () => {
        throw new Error('forced_integration_failure');
      },
      { connection: { url: redisUrl }, concurrency: 1 },
    );
    const failed = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('job_did_not_fail_in_time')), 10_000);
      failureWorker.on('failed', (job) => {
        if (job?.id !== jobId) return;
        clearTimeout(timer);
        resolve();
      });
    });
    await rawQueue.add('order.created', payload, {
      jobId,
      attempts: 1,
      removeOnFail: false,
    });
    await failed;
    await failureWorker.close();
    const state = await rawQueue.getJob(jobId);
    expect(await state?.getState()).toBe('failed');

    const factory = await createBullMqFactory(redisUrl);
    if (!factory) throw new Error('bullmq_factory_unavailable');
    queueFactory = factory;
  });

  afterAll(async () => {
    if (rawQueue) {
      await rawQueue.remove(jobId).catch(() => undefined);
      await rawQueue.close().catch(() => undefined);
    }
    if (queueFactory) await queueFactory.closeAll().catch(() => undefined);
    if (relayDatabase) await relayDatabase.close();
    if (admin) {
      await admin.db
        .execute(sql`delete from outbox_events where tenant_id = ${tenantId}::uuid`)
        .catch(() => undefined);
      await admin.db
        .execute(sql`delete from organizations where id = ${tenantId}::uuid`)
        .catch(() => undefined);
      await admin.close();
    }
  });

  it('re-queues the failed job and only then marks the event done', async () => {
    workerMetrics.reset();
    if (!queueFactory) throw new Error('queue factory not ready');

    const result = await runOutboxRelayOnce(relayDatabase, { queueFactory });

    // Other suites may leave pending rows in the shared database; assert this
    // event was published rather than an exact global count.
    expect(result.published).toBeGreaterThanOrEqual(1);
    expect(result.failed).toBe(0);
    expect(workerMetrics.getCounter('outbox_failed_job_requeued_total')).toBe(1);

    const events = await admin.db.execute<{ status: string }>(sql`
      select status from outbox_events where id = ${eventId}::uuid
    `);
    expect(events[0]?.status).toBe('done');

    const requeued = await queueFactory.getQueue('orders').getJobState?.(jobId);
    expect(requeued?.state).not.toBe('failed');
  });
});
