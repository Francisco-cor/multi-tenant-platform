import { createServer } from 'node:http';
import { isMetricsRequestAuthorized, metrics } from '@platform/observability';
import type { QueueFactory, QueueHealth } from './queues.js';
import { workerMetrics } from './worker-metrics.js';

export interface WorkerReadinessReport {
  status: 'ok' | 'degraded';
  service: 'worker';
  checks: {
    database: boolean;
    consumers: boolean;
    relay: boolean;
    scheduler: boolean;
    redis: QueueHealth['redis'];
    workersRunning: number;
    workersConfigured: number;
    outboxLagSeconds: number;
    outboxPending: number;
    dlqSize: number;
    dlqOldestAgeSeconds: number;
    relayAgeSeconds: number | null;
    schedulerAgeSeconds: number | null;
    lagPollAgeSeconds: number | null;
  };
  uptimeMs: number;
}

export interface ReadinessOptions {
  now?: (() => number) | undefined;
  /** A component is unhealthy when its last success is older than this. */
  relayStaleMs?: number | undefined;
  schedulerStaleMs?: number | undefined;
  lagPollStaleMs?: number | undefined;
  /** Ready degrades above this outbox lag. */
  outboxLagLimitSeconds?: number | undefined;
  /** Ready degrades when the oldest pending DLQ row is older than this. */
  dlqAgeLimitSeconds?: number | undefined;
  /** Queue/Redis health is cached for this long so probes do not ping Redis. */
  healthCacheMs?: number | undefined;
}

/**
 * Liveness of the worker components. Booleans are only the bootstrap flags;
 * readiness also requires a recent successful relay/scheduler/lag-poll tick so
 * a dead relay still reports degraded instead of a false Ready (P2-6).
 */
export class WorkerReadinessState {
  private readonly startedAt = Date.now();
  private readonly now: () => number;
  private readonly relayStaleMs: number;
  private readonly schedulerStaleMs: number;
  private readonly lagPollStaleMs: number;
  private readonly outboxLagLimitSeconds: number;
  private readonly dlqAgeLimitSeconds: number;
  private readonly healthCacheMs: number;
  private database = false;
  private consumers = false;
  private relay = false;
  private scheduler = false;
  private stopping = false;
  private outboxLagSeconds = 0;
  private outboxPending = 0;
  private dlqSize = 0;
  private dlqOldestAgeSeconds = 0;
  private lastRelayTickAt: number | null = null;
  private lastSchedulerTickAt: number | null = null;
  private lastLagPollAt: number | null = null;
  private cachedQueueHealth: QueueHealth | null = null;
  private cachedQueueHealthAt = 0;

  constructor(options: ReadinessOptions = {}) {
    this.now = options.now ?? Date.now;
    this.relayStaleMs = options.relayStaleMs ?? 30_000;
    this.schedulerStaleMs = options.schedulerStaleMs ?? 120_000;
    this.lagPollStaleMs = options.lagPollStaleMs ?? 30_000;
    this.outboxLagLimitSeconds = options.outboxLagLimitSeconds ?? 300;
    this.dlqAgeLimitSeconds = options.dlqAgeLimitSeconds ?? 3600;
    this.healthCacheMs = options.healthCacheMs ?? 5_000;
  }

  setDatabase(value: boolean): void {
    this.database = value;
  }

  setConsumers(value: boolean): void {
    this.consumers = value;
  }

  setRelay(value: boolean): void {
    this.relay = value;
  }

  setScheduler(value: boolean): void {
    this.scheduler = value;
  }

  setStopping(value: boolean): void {
    this.stopping = value;
  }

  setOutbox(lagSeconds: number, pending: number): void {
    this.outboxLagSeconds = lagSeconds;
    this.outboxPending = pending;
    this.lastLagPollAt = this.now();
  }

  setDlq(size: number, oldestAgeSeconds = 0): void {
    this.dlqSize = size;
    this.dlqOldestAgeSeconds = oldestAgeSeconds;
  }

  /** Relay heartbeat: called after every tick (success or failure). */
  markRelayTick(ok: boolean): void {
    if (ok) this.lastRelayTickAt = this.now();
  }

  /** Scheduler heartbeat. */
  markSchedulerTick(ok: boolean): void {
    if (ok) this.lastSchedulerTickAt = this.now();
  }

  private ageSeconds(at: number | null): number | null {
    return at === null ? null : Math.max(0, Math.round((this.now() - at) / 1000));
  }

  /**
   * Queue/Redis health is cached for a few seconds: probes run every few
   * seconds per replica and each uncached report pings Redis (B-38).
   */
  private async queueHealth(queueFactory: QueueFactory | null): Promise<QueueHealth> {
    if (!queueFactory?.getHealth) {
      return { redis: 'not_configured', configuredWorkers: 0, runningWorkers: 0, queues: [] };
    }
    const age = this.now() - this.cachedQueueHealthAt;
    if (this.cachedQueueHealth && age >= 0 && age < this.healthCacheMs) {
      return this.cachedQueueHealth;
    }
    const health = await queueFactory.getHealth().catch(
      () =>
        ({
          redis: 'fail' as const,
          configuredWorkers: 0,
          runningWorkers: 0,
          queues: [],
        }) satisfies QueueHealth,
    );
    this.cachedQueueHealth = health;
    this.cachedQueueHealthAt = this.now();
    return health;
  }

  async report(queueFactory: QueueFactory | null): Promise<WorkerReadinessReport> {
    const queueHealth = await this.queueHealth(queueFactory);

    const relayAge = this.ageSeconds(this.lastRelayTickAt);
    const schedulerAge = this.ageSeconds(this.lastSchedulerTickAt);
    const lagPollAge = this.ageSeconds(this.lastLagPollAt);
    const relayHealthy = relayAge !== null && relayAge * 1000 <= this.relayStaleMs;
    const schedulerHealthy = schedulerAge !== null && schedulerAge * 1000 <= this.schedulerStaleMs;
    const lagPollHealthy = lagPollAge !== null && lagPollAge * 1000 <= this.lagPollStaleMs;
    const backlogHealthy = this.outboxLagSeconds <= this.outboxLagLimitSeconds;
    const dlqHealthy = this.dlqOldestAgeSeconds <= this.dlqAgeLimitSeconds;

    const ready =
      !this.stopping &&
      this.database &&
      this.consumers &&
      this.relay &&
      this.scheduler &&
      relayHealthy &&
      schedulerHealthy &&
      lagPollHealthy &&
      backlogHealthy &&
      dlqHealthy &&
      queueHealth.redis === 'ok' &&
      queueHealth.runningWorkers > 0 &&
      queueHealth.runningWorkers === queueHealth.configuredWorkers;

    return {
      status: ready ? 'ok' : 'degraded',
      service: 'worker',
      checks: {
        database: this.database,
        consumers: this.consumers,
        relay: this.relay && relayHealthy,
        scheduler: this.scheduler && schedulerHealthy,
        redis: queueHealth.redis,
        workersRunning: queueHealth.runningWorkers,
        workersConfigured: queueHealth.configuredWorkers,
        outboxLagSeconds: this.outboxLagSeconds,
        outboxPending: this.outboxPending,
        dlqSize: this.dlqSize,
        dlqOldestAgeSeconds: this.dlqOldestAgeSeconds,
        relayAgeSeconds: relayAge,
        schedulerAgeSeconds: schedulerAge,
        lagPollAgeSeconds: lagPollAge,
      },
      uptimeMs: this.now() - this.startedAt,
    };
  }
}

export interface WorkerHealthServer {
  /** Bound port (useful when `options.port` is 0 in tests). */
  port: number;
  close(): Promise<void>;
}

export interface WorkerHealthServerOptions {
  host: string;
  port: number;
  /** When set, `/metrics` requires `authorization: Bearer <token>` (P3-6). */
  metricsToken?: string | undefined;
}

const LOOPBACK_HOSTS = new Set(['localhost', '::1', '[::1]']);

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host) || host.startsWith('127.');
}

export interface WorkerHealthBindingOptions {
  /** Configured bind address (`WORKER_HEALTH_HOST`); defaults to 0.0.0.0. */
  host: string | undefined;
  /** Configured scrape token (`WORKER_METRICS_TOKEN`); blank means unset. */
  metricsToken: string | undefined;
  productionLike: boolean;
}

export interface WorkerHealthBinding {
  host: string;
  metricsToken?: string | undefined;
}

/**
 * Resolve the health-server bind address, failing closed when a production-like
 * worker would expose an unauthenticated `/metrics` on a public interface. The
 * old behaviour only logged a warning, so an unset `WORKER_METRICS_TOKEN`
 * published queue/DLQ/outbox counters on all interfaces (B-28). A configured
 * token keeps the historical `0.0.0.0` default; without one the listener may
 * only bind loopback.
 */
export function resolveWorkerHealthBinding(
  options: WorkerHealthBindingOptions,
): WorkerHealthBinding {
  const host = options.host?.trim() || '0.0.0.0';
  const token = options.metricsToken?.trim();
  if (token) return { host, metricsToken: token };
  if (options.productionLike && !isLoopbackHost(host)) {
    throw new Error('worker_metrics_token_required');
  }
  return { host };
}

export async function startWorkerHealthServer(
  state: WorkerReadinessState,
  queueFactory: () => QueueFactory | null,
  options: WorkerHealthServerOptions,
): Promise<WorkerHealthServer> {
  const server = createServer(async (request, response) => {
    try {
      if (request.url === '/health/live') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ status: 'ok', service: 'worker' }));
        return;
      }
      if (request.url === '/health/ready') {
        const report = await state.report(queueFactory());
        response.writeHead(report.status === 'ok' ? 200 : 503, {
          'content-type': 'application/json',
        });
        response.end(JSON.stringify(report));
        return;
      }
      if (request.url === '/metrics') {
        // Same constant-time helper (and header set) as the API /metrics route
        // instead of a second, plain-string comparison (B-28/B-29).
        if (
          options.metricsToken &&
          !isMetricsRequestAuthorized(request.headers, options.metricsToken)
        ) {
          response.writeHead(401, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: 'unauthorized' }));
          return;
        }
        const local = workerMetrics.toPrometheus();
        response.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
        response.end(local ? `${metrics.toPrometheus()}\n${local}` : metrics.toPrometheus());
        return;
      }
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'not_found' }));
    } catch {
      response.writeHead(503, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ status: 'degraded', service: 'worker' }));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => resolve());
  });
  const address = server.address();
  const boundPort = address && typeof address === 'object' ? address.port : options.port;
  return {
    port: boundPort,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
