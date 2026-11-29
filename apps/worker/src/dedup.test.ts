import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isProcessed,
  JobInProgressError,
  JobLeaseLostError,
  markProcessed,
  releaseOwnedJobs,
  startJobLeaseHeartbeat,
  withDedup,
} from './dedup.js';
import { createFakeDatabase } from './testing/fakeDatabase.js';
import { workerMetrics } from './worker-metrics.js';

const jobId = 'job-1234567890';
const tenantId = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  workerMetrics.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('processed_jobs dedupe', () => {
  it('reads a jsonb result as text so a cache hit returns the object (P1-1)', async () => {
    const fake = createFakeDatabase(({ text }) => {
      if (text.includes('select result::text')) return [{ result: '{"status":"paid"}' }];
      throw new Error(`unexpected query: ${text}`);
    });

    await expect(isProcessed(fake.handle, jobId, tenantId)).resolves.toEqual({
      hit: true,
      result: { status: 'paid' },
    });
    expect(fake.queries.find((q) => q.includes('select result'))).toContain('result::text');
  });

  it('returns the cached result without running the handler', async () => {
    const fake = createFakeDatabase(({ text }) => {
      if (text.includes('insert into processed_jobs')) return [];
      if (text.includes('update processed_jobs')) return [];
      if (text.includes('select status, result::text')) {
        return [{ status: 'completed', result: '{"ok":true}' }];
      }
      throw new Error(`unexpected query: ${text}`);
    });

    let called = false;
    const result = await withDedup(fake.handle, { jobId, tenantId, queue: 'orders' }, async () => {
      called = true;
      return { ok: false };
    });
    expect(called).toBe(false);
    expect(result).toEqual({ deduped: true, result: { ok: true } });
  });

  it('throws job_in_progress for an unexpired lease held by another worker (P2-5)', async () => {
    const fake = createFakeDatabase(({ text }) => {
      if (text.includes('insert into processed_jobs')) return [];
      if (text.includes('update processed_jobs')) return [];
      if (text.includes('select status, result::text')) {
        return [{ status: 'processing', result: null }];
      }
      throw new Error(`unexpected query: ${text}`);
    });

    await expect(
      withDedup(fake.handle, { jobId, tenantId, queue: 'orders' }, async () => ({ ok: true })),
    ).rejects.toBeInstanceOf(JobInProgressError);
  });

  it('fails with job_lease_lost when completion updates zero rows (D-09)', async () => {
    const fake = createFakeDatabase(({ text }) => {
      if (text.includes('insert into processed_jobs')) return [{ status: 'processing' }];
      if (text.includes('update processed_jobs') && text.includes("status='completed'")) return [];
      if (text.includes('delete from processed_jobs')) return [];
      throw new Error(`unexpected query: ${text}`);
    });

    await expect(
      markProcessed(fake.handle, { jobId, tenantId, leaseToken: 'lease-1', result: { ok: true } }),
    ).rejects.toBeInstanceOf(JobLeaseLostError);

    // After a takeover the row belongs to the new owner: never delete it.
    await expect(
      withDedup(fake.handle, { jobId, tenantId, queue: 'orders' }, async () => ({ ok: true }), {
        leaseRenewalMs: 60_000,
      }),
    ).rejects.toBeInstanceOf(JobLeaseLostError);
    expect(fake.queries.some((q) => q.includes('delete from processed_jobs'))).toBe(false);
  });

  it('marks the job completed under its lease on success and binds the lease constant (F10)', async () => {
    const fake = createFakeDatabase(({ text }) => {
      if (text.includes('insert into processed_jobs')) return [{ status: 'processing' }];
      if (text.includes('update processed_jobs') && text.includes("status='completed'")) {
        return [{ id: jobId }];
      }
      throw new Error(`unexpected query: ${text}`);
    });

    const result = await withDedup(fake.handle, { jobId, tenantId, queue: 'orders' }, async () => ({
      ok: true,
    }));
    expect(result).toEqual({ deduped: false, result: { ok: true } });
    expect(fake.queries.some((q) => q.includes('lease_token'))).toBe(true);

    const claim = fake.queries.find((q) => q.includes('insert into processed_jobs'));
    expect(claim).toBeDefined();
    expect(claim).not.toContain("interval '5 minutes'");
    expect(claim).toContain('milliseconds');
  });

  it('releases leases owned by this process before the database closes (F6)', async () => {
    let handlerStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      handlerStarted = resolve;
    });
    let finishHandler!: () => void;
    const gate = new Promise<void>((resolve) => {
      finishHandler = resolve;
    });
    const fake = createFakeDatabase(({ text }) => {
      if (text.includes('insert into processed_jobs')) return [{ status: 'processing' }];
      if (text.includes('delete from processed_jobs')) return [];
      if (text.includes('update processed_jobs') && text.includes("status='completed'")) return [];
      throw new Error(`unexpected query: ${text}`);
    });

    const running = withDedup(fake.handle, { jobId, tenantId, queue: 'orders' }, async () => {
      handlerStarted();
      await gate;
      return { ok: true };
    });
    await started;

    await expect(releaseOwnedJobs(fake.handle)).resolves.toBe(1);
    expect(fake.queries.some((q) => q.includes('delete from processed_jobs'))).toBe(true);
    // The ownership registry is cleared: shutdown does not delete twice.
    await expect(releaseOwnedJobs(fake.handle)).resolves.toBe(0);

    finishHandler();
    await expect(running).rejects.toBeInstanceOf(JobLeaseLostError);
  });

  it('tolerates transient heartbeat renewal failures without discarding the result (F7)', async () => {
    vi.useFakeTimers();
    let renewals = 0;
    const fake = createFakeDatabase(({ text }) => {
      if (text.includes('insert into processed_jobs')) return [{ status: 'processing' }];
      if (text.includes('update processed_jobs') && text.includes('lease_until=now() +')) {
        renewals += 1;
        throw new Error('transient_db_error');
      }
      if (text.includes('update processed_jobs') && text.includes("status='completed'")) {
        return [{ id: jobId }];
      }
      throw new Error(`unexpected query: ${text}`);
    });

    let handlerStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      handlerStarted = resolve;
    });
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let leaseLostCalls = 0;
    const running = withDedup(
      fake.handle,
      { jobId, tenantId, queue: 'orders' },
      async () => {
        handlerStarted();
        await gate;
        return { ok: true };
      },
      { leaseRenewalMs: 10, onLeaseLost: () => (leaseLostCalls += 1) },
    );

    await started;
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(10);
    expect(renewals).toBe(2);

    finish();
    await expect(running).resolves.toEqual({ deduped: false, result: { ok: true } });
    expect(leaseLostCalls).toBe(0);
    expect(workerMetrics.getCounter('job_lease_lost_total')).toBe(0);
  });

  it('declares a lease lost only after N failures and a failed ownership read (F7)', async () => {
    vi.useFakeTimers();
    const fake = createFakeDatabase(({ text }) => {
      if (text.includes('update processed_jobs') && text.includes('lease_until=now() +')) {
        throw new Error('db_down');
      }
      if (text.includes('select job_id as id from processed_jobs')) return [];
      throw new Error(`unexpected query: ${text}`);
    });

    const heartbeat = startJobLeaseHeartbeat(
      fake.handle,
      { jobId, tenantId, leaseToken: 'lease-1' },
      { renewalMs: 10 },
    );
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(10);
    expect(heartbeat.lost()).toBe(false);

    await vi.advanceTimersByTimeAsync(10);
    expect(heartbeat.lost()).toBe(true);
    expect(workerMetrics.getCounter('job_lease_lost_total')).toBe(1);
    await heartbeat.stop();
  });

  it('logs and counts a failed claim release instead of swallowing it (F8)', async () => {
    const fake = createFakeDatabase(({ text }) => {
      if (text.includes('insert into processed_jobs')) return [{ status: 'processing' }];
      if (text.includes('delete from processed_jobs')) throw new Error('release_failed');
      throw new Error(`unexpected query: ${text}`);
    });

    await expect(
      withDedup(fake.handle, { jobId, tenantId, queue: 'orders' }, async () => {
        throw new Error('handler_failed');
      }),
    ).rejects.toThrow('handler_failed');
    expect(workerMetrics.getCounter('job_release_failures_total')).toBe(1);
  });
});
