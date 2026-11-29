/**
 * Shutdown with an enforced deadline.
 *
 * `closeAll()` waits for in-flight jobs and can hang (hung HTTP / S3 / Redis
 * retries). The pod must still terminate within its grace period, so the close
 * is raced against the deadline and a forced close is awaited on timeout
 * (P1-6, F5).
 */
export interface ShutdownOptions {
  reason: string;
  exitCode?: number;
  deadlineMs?: number;
  /** Ordered cleanup: relay, scheduler, workers, timers, servers, databases. */
  close: () => Promise<void>;
  /** Abort in-flight work and close workers without draining. */
  force?: () => Promise<void>;
  exit: (code: number) => void;
  now?: () => number;
}

export type ShutdownOutcome = 'completed' | 'failed' | 'timed_out';

export const SHUTDOWN_DEADLINE_MS = 30_000;

export async function runShutdown(options: ShutdownOptions): Promise<ShutdownOutcome> {
  const now = options.now ?? Date.now;
  const deadlineMs = options.deadlineMs ?? SHUTDOWN_DEADLINE_MS;
  const exitCode = options.exitCode ?? 0;
  const deadline = now() + deadlineMs;

  // Intentionally referenced (not unref'd): while `close()` awaits only
  // unref'd handles, an unref'd deadline timer would let node exit 0 before
  // the deadline fires, skipping both force() and the exit-code logic.
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), Math.max(0, deadline - now()));
  });

  const outcome = await Promise.race([
    Promise.resolve()
      .then(() => options.close())
      .then((): ShutdownOutcome => 'completed')
      .catch((): ShutdownOutcome => 'failed'),
    timeout.then((): ShutdownOutcome => 'timed_out'),
  ]);

  // A failed drain abandons in-flight jobs: never let the orchestrator read it
  // as a clean terminate.
  let finalExitCode = outcome === 'completed' ? exitCode : exitCode === 0 ? 1 : exitCode;
  if (outcome === 'timed_out' && options.force) {
    try {
      // Await to completion: closeResources(force) is idempotent and bounded by
      // the caller. Exiting mid-force leaves queues and leases half-closed.
      await options.force();
    } catch {
      finalExitCode = exitCode === 0 ? 1 : exitCode;
    }
  }

  // Keep the deadline timer referenced until shutdown (including force) ends.
  if (timer) clearTimeout(timer);
  options.exit(finalExitCode);
  return outcome;
}
