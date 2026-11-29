import { afterEach, describe, expect, it, vi } from 'vitest';
import { runShutdown } from './lifecycle.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('worker shutdown deadline (P1-6, F5)', () => {
  it('force-closes and exits non-zero when close never resolves', async () => {
    vi.useFakeTimers();
    const exits: number[] = [];
    let forced = false;

    const running = runShutdown({
      reason: 'SIGTERM',
      deadlineMs: 30_000,
      close: () => new Promise<void>(() => undefined),
      force: async () => {
        forced = true;
      },
      exit: (code) => exits.push(code),
      now: () => 0,
    });

    await vi.advanceTimersByTimeAsync(30_001);
    await expect(running).resolves.toBe('timed_out');
    expect(forced).toBe(true);
    expect(exits).toEqual([1]);
  });

  it('exits with the requested code after a clean close', async () => {
    const exits: number[] = [];
    const outcome = await runShutdown({
      reason: 'SIGINT',
      exitCode: 0,
      deadlineMs: 1_000,
      close: async () => undefined,
      exit: (code) => exits.push(code),
    });
    expect(outcome).toBe('completed');
    expect(exits).toEqual([0]);
  });

  it('exits non-zero when a drain with the default exit code fails', async () => {
    vi.useFakeTimers();
    const exits: number[] = [];
    const outcome = await runShutdown({
      reason: 'SIGTERM',
      deadlineMs: 30_000,
      close: async () => {
        throw new Error('db_close_failed');
      },
      exit: (code) => exits.push(code),
      now: () => 0,
    });
    expect(outcome).toBe('failed');
    expect(exits).toEqual([1]);
  });

  it('treats a synchronously throwing close as a failure and exits non-zero', async () => {
    const exits: number[] = [];
    const outcome = await runShutdown({
      reason: 'SIGTERM',
      deadlineMs: 1_000,
      close: () => {
        throw new Error('scheduler_stop_failed');
      },
      exit: (code) => exits.push(code),
    });
    expect(outcome).toBe('failed');
    expect(exits).toEqual([1]);
  });

  it('awaits a forced close to completion before exiting', async () => {
    vi.useFakeTimers();
    const exits: number[] = [];
    let finishForce!: () => void;
    const forceFinished = new Promise<void>((resolve) => {
      finishForce = resolve;
    });

    const running = runShutdown({
      reason: 'SIGTERM',
      deadlineMs: 1_000,
      close: () => new Promise<void>(() => undefined),
      force: () => forceFinished,
      exit: (code) => exits.push(code),
      now: () => 0,
    });

    await vi.advanceTimersByTimeAsync(1_001);
    expect(exits).toEqual([]);
    finishForce();
    await expect(running).resolves.toBe('timed_out');
    expect(exits).toEqual([1]);
  });

  it('exits non-zero when the forced close rejects', async () => {
    vi.useFakeTimers();
    const exits: number[] = [];
    const running = runShutdown({
      reason: 'SIGTERM',
      deadlineMs: 1_000,
      close: () => new Promise<void>(() => undefined),
      force: async () => {
        throw new Error('force_failed');
      },
      exit: (code) => exits.push(code),
      now: () => 0,
    });

    await vi.advanceTimersByTimeAsync(1_001);
    await expect(running).resolves.toBe('timed_out');
    expect(exits).toEqual([1]);
  });
});
