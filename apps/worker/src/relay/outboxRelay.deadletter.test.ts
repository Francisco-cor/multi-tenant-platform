import { describe, expect, it } from 'vitest';
import {
  buildOutboxDlqPayload,
  OUTBOX_CHUNK_SIZE,
  OUTBOX_DEAD_LETTER_MAX_ATTEMPTS,
  redriveDeadLetterEvents,
  runOutboxRelayOnce,
} from './outboxRelay.js';
import type { JobPayload, QueueAdapter, QueueFactory } from '../queues.js';
import { createFakeDatabase } from '../testing/fakeDatabase.js';
import { workerMetrics } from '../worker-metrics.js';

const tenantId = '11111111-1111-4111-8111-111111111111';
const aggregateId = '22222222-2222-2222-2222-222222222222';

function event(overrides: Record<string, unknown> = {}) {
  return {
    id: '33333333-3333-3333-3333-333333333333',
    tenant_id: tenantId,
    aggregate_type: 'order',
    aggregate_id: aggregateId,
    event_type: 'order.paid',
    payload_version: 1,
    payload: '{"orderId":"o-1"}',
    attempts: 0,
    correlation_id: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function rejectingQueue(): { factory: QueueFactory; added: JobPayload[] } {
  const added: JobPayload[] = [];
  const adapter: QueueAdapter = {
    name: 'orders',
    async add(payload) {
      added.push(payload);
      throw new Error('redis_connection_refused');
    },
    async remove() {
      return false;
    },
    async close() {
      return undefined;
    },
  };
  return {
    added,
    factory: {
      getQueue: () => adapter,
      closeAll: async () => undefined,
    },
  };
}

function acceptingQueue(): {
  factory: QueueFactory;
  added: JobPayload[];
  jobIds: string[];
} {
  const added: JobPayload[] = [];
  const jobIds: string[] = [];
  const adapter: QueueAdapter = {
    name: 'orders',
    async add(payload, opts) {
      added.push(payload);
      jobIds.push(opts?.jobId ?? 'missing');
      return { jobId: opts?.jobId ?? 'x', accepted: true };
    },
    async remove() {
      return false;
    },
    async close() {
      return undefined;
    },
  };
  return {
    added,
    jobIds,
    factory: { getQueue: () => adapter, closeAll: async () => undefined },
  };
}

function duplicateQueue(): { factory: QueueFactory; added: JobPayload[] } {
  const added: JobPayload[] = [];
  const adapter: QueueAdapter = {
    name: 'orders',
    async add(payload, opts) {
      added.push(payload);
      return { jobId: opts?.jobId ?? 'x', accepted: false };
    },
    async remove() {
      return false;
    },
    async close() {
      return undefined;
    },
  };
  return {
    added,
    factory: { getQueue: () => adapter, closeAll: async () => undefined },
  };
}

function dedupedQueue(
  state: 'waiting' | 'active' | 'delayed' | 'completed' | 'failed' | 'unknown',
  retrySucceeds = true,
): { factory: QueueFactory; retried: string[] } {
  const retried: string[] = [];
  const adapter: QueueAdapter = {
    name: 'orders',
    async add(_payload, opts) {
      return { jobId: opts?.jobId ?? 'x', accepted: false, state };
    },
    async retryFailed(jobId) {
      retried.push(jobId);
      return retrySucceeds;
    },
    async remove() {
      return false;
    },
    async close() {
      return undefined;
    },
  };
  return {
    retried,
    factory: { getQueue: () => adapter, closeAll: async () => undefined },
  };
}

function relayDatabase(rows: unknown[]) {
  let served = false;
  return createFakeDatabase(({ text }) => {
    if (text.includes('select') && text.includes('from outbox_events')) {
      if (served) return [];
      served = true;
      return rows;
    }
    return [];
  });
}

describe('outbox relay failure policy', () => {
  it('keeps retrying a young event during a Redis outage instead of dead-lettering it (P1-3)', async () => {
    const now = new Date('2026-01-02T00:00:00.000Z');
    const fake = relayDatabase([
      event({
        attempts: 4,
        created_at: now.toISOString(),
        age_ms: 2 * 60 * 60 * 1000,
      }),
    ]);
    const queue = rejectingQueue();

    const result = await runOutboxRelayOnce(fake.handle, {
      queueFactory: queue.factory,
      now: () => now,
    });

    expect(result.failed).toBe(1);
    expect(result.deadLettered).toBe(0);
    const update = fake.queries.find((q) => q.includes('update outbox_events'));
    expect(update).toContain("status = 'pending'");
    expect(fake.queries.some((q) => q.includes('insert into dlq_jobs'))).toBe(false);
  });

  it('dead-letters after the DB-measured age threshold and repeated attempts (F14)', async () => {
    const now = new Date('2026-01-02T00:00:00.000Z');
    const fake = relayDatabase([
      event({
        attempts: 5,
        created_at: now.toISOString(),
        // The app clock says the event is brand new; the DB clock says 25h old.
        age_ms: 25 * 60 * 60 * 1000,
      }),
    ]);
    const queue = rejectingQueue();

    const result = await runOutboxRelayOnce(fake.handle, {
      queueFactory: queue.factory,
      now: () => now,
    });

    expect(result.deadLettered).toBe(1);
    expect(fake.queries.some((q) => q.includes("status = 'dead_letter'"))).toBe(true);
    expect(fake.queries.some((q) => q.includes('insert into dlq_jobs'))).toBe(true);
  });

  it('dead-letters at the hard attempt cap even when the event is younger than 24h (F13)', async () => {
    workerMetrics.reset();
    const now = new Date('2026-01-02T00:00:00.000Z');
    const fake = relayDatabase([
      event({
        attempts: OUTBOX_DEAD_LETTER_MAX_ATTEMPTS - 1,
        created_at: now.toISOString(),
        age_ms: 60_000,
      }),
    ]);
    const queue = rejectingQueue();

    const result = await runOutboxRelayOnce(fake.handle, {
      queueFactory: queue.factory,
      now: () => now,
    });

    expect(result.failed).toBe(1);
    expect(result.deadLettered).toBe(1);
    expect(fake.queries.some((q) => q.includes("status = 'dead_letter'"))).toBe(true);
    expect(workerMetrics.getCounter('outbox_event_stuck_total')).toBe(1);
    expect(workerMetrics.getCounter('outbox_dead_letter_total')).toBe(1);
  });

  it('persists the real event payload when dead-lettering (F2)', () => {
    const payload = buildOutboxDlqPayload(event({ payload: '{"orderId":"o-9"}' }));
    expect(payload).toMatchObject({
      tenantId,
      aggregateId,
      eventType: 'order.paid',
      payload: { orderId: 'o-9' },
    });
    // A malformed payload is kept verbatim instead of making the DLQ write fail.
    expect(buildOutboxDlqPayload(event({ payload: 'not-json' })).payload).toBe('not-json');
  });

  it('isolates a poison payload to its own row', async () => {
    const now = new Date('2026-01-02T00:00:00.000Z');
    const fake = relayDatabase([
      event({ id: 'poison-event', payload: 'not-json' }),
      event({ id: 'good-event', payload: '{"orderId":"o-2"}' }),
    ]);
    const queue = acceptingQueue();

    const result = await runOutboxRelayOnce(fake.handle, {
      queueFactory: queue.factory,
      now: () => now,
    });

    expect(result.claimed).toBe(2);
    expect(result.published).toBe(1);
    expect(result.failed).toBe(1);
    expect(queue.added).toHaveLength(1);
    expect(queue.added[0]?.eventId).toBe('good-event');
    expect(OUTBOX_CHUNK_SIZE).toBeGreaterThan(0);
  });

  it('counts duplicate publishes separately from failures (F11)', async () => {
    workerMetrics.reset();
    const fake = relayDatabase([event()]);
    const queue = duplicateQueue();

    const result = await runOutboxRelayOnce(fake.handle, {
      queueFactory: queue.factory,
      now: () => new Date('2026-01-02T00:00:00.000Z'),
    });

    expect(result.published).toBe(1);
    expect(queue.added).toHaveLength(1);
    expect(workerMetrics.getCounter('outbox_publish_duplicates_total')).toBe(1);
    expect(workerMetrics.getCounter('outbox_publish_failures_total')).toBe(0);
  });

  it('re-queues a failed job instead of marking its event done (B-05)', async () => {
    workerMetrics.reset();
    const fake = relayDatabase([event()]);
    const queue = dedupedQueue('failed');

    const result = await runOutboxRelayOnce(fake.handle, {
      queueFactory: queue.factory,
      now: () => new Date('2026-01-02T00:00:00.000Z'),
    });

    expect(result.published).toBe(1);
    expect(result.failed).toBe(0);
    expect(queue.retried).toHaveLength(1);
    expect(workerMetrics.getCounter('outbox_failed_job_requeued_total')).toBe(1);
    expect(fake.queries.some((q) => q.includes("status = 'done'"))).toBe(true);
  });

  it('keeps the event pending when a failed job cannot be re-queued (B-05)', async () => {
    workerMetrics.reset();
    const fake = relayDatabase([event()]);
    const queue = dedupedQueue('failed', false);

    const result = await runOutboxRelayOnce(fake.handle, {
      queueFactory: queue.factory,
      now: () => new Date('2026-01-02T00:00:00.000Z'),
    });

    expect(result.published).toBe(0);
    expect(result.failed).toBe(1);
    expect(fake.queries.some((q) => q.includes("status = 'done'"))).toBe(false);
    expect(fake.queries.some((q) => q.includes("status = 'pending'"))).toBe(true);
  });

  it('treats a live or completed job as published and never re-runs it (B-05)', async () => {
    for (const state of ['waiting', 'active', 'delayed', 'completed'] as const) {
      workerMetrics.reset();
      const fake = relayDatabase([event({ id: `event-${state}` })]);
      const queue = dedupedQueue(state);

      const result = await runOutboxRelayOnce(fake.handle, {
        queueFactory: queue.factory,
        now: () => new Date('2026-01-02T00:00:00.000Z'),
      });

      expect(result.published, state).toBe(1);
      expect(queue.retried, state).toHaveLength(0);
      expect(workerMetrics.getCounter('outbox_publish_duplicates_total'), state).toBe(1);
    }
  });

  it('fails closed when the queue cannot report the deduped job state (B-05)', async () => {
    workerMetrics.reset();
    const fake = relayDatabase([event()]);
    const queue = dedupedQueue('unknown');

    const result = await runOutboxRelayOnce(fake.handle, {
      queueFactory: queue.factory,
      now: () => new Date('2026-01-02T00:00:00.000Z'),
    });

    expect(result.published).toBe(0);
    expect(result.failed).toBe(1);
    expect(fake.queries.some((q) => q.includes("status = 'done'"))).toBe(false);
  });

  it('catches a DLQ bookkeeping failure instead of rolling back the chunk (F1)', async () => {
    const now = new Date('2026-01-02T00:00:00.000Z');
    const fake = createFakeDatabase(({ text }) => {
      if (text.includes('select') && text.includes('from outbox_events')) {
        return [
          event({
            attempts: OUTBOX_DEAD_LETTER_MAX_ATTEMPTS - 1,
            created_at: now.toISOString(),
            age_ms: 0,
          }),
        ];
      }
      if (text.includes('insert into dlq_jobs')) throw new Error('dlq_write_failed');
      return [];
    });
    const queue = rejectingQueue();

    const result = await runOutboxRelayOnce(fake.handle, {
      queueFactory: queue.factory,
      now: () => now,
    });

    expect(result.failed).toBe(1);
    expect(result.deadLettered).toBe(0);
    expect(fake.queries.some((q) => q.includes('rollback to savepoint outbox_bookkeeping'))).toBe(
      true,
    );
    expect(fake.queries.some((q) => q.includes("status = 'dead_letter'"))).toBe(false);
  });

  it('gives distinct events of the same aggregate and type distinct job ids (P2-3)', async () => {
    const now = new Date('2026-01-02T00:00:00.000Z');
    const fake = relayDatabase([event({ id: 'event-a' }), event({ id: 'event-b' })]);
    const queue = acceptingQueue();

    await runOutboxRelayOnce(fake.handle, { queueFactory: queue.factory, now: () => now });
    expect(queue.added).toHaveLength(2);
    expect(queue.jobIds[0]).not.toBe(queue.jobIds[1]);
    expect(queue.added[0]?.eventId).not.toBe(queue.added[1]?.eventId);
  });

  it('re-drives dead-letter events back to pending and marks their DLQ rows (P1-3)', async () => {
    const fake = createFakeDatabase(({ text }) => {
      if (text.includes('update outbox_events') && text.includes('returning')) {
        return [
          {
            id: 'event-dead',
            tenant_id: tenantId,
            aggregate_type: 'order',
            aggregate_id: aggregateId,
            event_type: 'order.paid',
          },
        ];
      }
      return [];
    });

    const result = await redriveDeadLetterEvents(fake.handle, {
      now: new Date('2026-01-02T00:00:00.000Z'),
    });
    expect(result.redriven).toBe(1);
    expect(result.ids).toEqual(['event-dead']);
    const redrive = fake.queries.find((q) => q.includes('update outbox_events'));
    expect(redrive).toContain("status = 'pending'");
    // The redrive is bounded by the DLQ replay count and does not grow
    // `last_error` without limit (B-40).
    expect(redrive).toContain('replay_count <');
    expect(redrive).toContain("left('redrive:'");
    expect(fake.queries.some((q) => q.includes('update dlq_jobs'))).toBe(true);
  });

  it('reports nothing when no dead-letter event has replay budget left (B-40)', async () => {
    const fake = createFakeDatabase(({ text }) => {
      if (text.includes('update outbox_events')) return [];
      return [];
    });

    const result = await redriveDeadLetterEvents(fake.handle, {
      now: new Date('2026-01-02T00:00:00.000Z'),
      maxReplays: 1,
    });
    expect(result).toEqual({ redriven: 0, ids: [] });
    expect(fake.queries.some((q) => q.includes('update dlq_jobs'))).toBe(false);
  });
});
