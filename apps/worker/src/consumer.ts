import type { DatabaseHandle } from '@platform/db';
import {
  EVENT_CONTRACTS,
  getEventContract,
  supportsEventPayloadVersion,
} from '@platform/contracts';
import { metrics } from '@platform/observability';
import { claimWebhookDelivery, deliverWebhook } from './jobs/deliverWebhook.js';
import { deliverPendingWebhooks } from './jobs/deliverWebhook.js';
import { expireReservations } from './jobs/expireReservations.js';
import { gcFiles } from './jobs/gcFiles.js';
import { processPayment } from './jobs/processPayment.js';
import { reconcilePayments } from './jobs/reconcilePayments.js';
import { redriveDeadLetterEvents } from './relay/outboxRelay.js';
import { createPaymentProvider } from './providers/createPaymentProvider.js';
import type { PaymentProvider } from './providers/paymentProvider.js';
import { createWorkerObjectStore } from './s3-delete.js';
import { processJob, queueConfig, runWithTimeout, type JobContext } from './processor.js';
import type { JobPayload, QueueName, QueueProcessor } from './queues.js';

/**
 * Events produced by the API and worker today. Events whose business effect is
 * already committed in the originating transaction are intentionally explicit
 * acknowledgements below; an event outside this registry must fail and be
 * retried/DLQ'd instead of being silently discarded.
 */
export const REGISTERED_EVENT_TYPES = new Set(Object.keys(EVENT_CONTRACTS));

export function isRegisteredEventType(eventType: string): boolean {
  return REGISTERED_EVENT_TYPES.has(eventType);
}

function payloadRecord(payload: JobPayload): Record<string, unknown> {
  return payload.payload && typeof payload.payload === 'object'
    ? (payload.payload as Record<string, unknown>)
    : {};
}

/** Build the single entrypoint used by every BullMQ consumer. */
async function processGlobalMaintenance(
  db: DatabaseHandle,
  globalDb: DatabaseHandle,
  payload: JobPayload,
  paymentProvider: PaymentProvider | null,
  signal?: AbortSignal,
): Promise<unknown> {
  switch (payload.eventType) {
    case 'maintenance.expire_reservations':
      // Tenant-table jobs list due tenants through the SECURITY DEFINER helper
      // and run each tenant on the platform_app handle (B-01).
      return expireReservations(db, globalDb);
    case 'maintenance.deliver_pending_webhooks':
      // webhook_deliveries is a global dispatcher table with a platform_worker
      // policy (0025); it stays a single cross-tenant pass.
      return deliverPendingWebhooks(globalDb, signal ? { signal } : {});
    case 'maintenance.reconcile_payments':
      if (!paymentProvider) throw new Error('payment_provider_not_configured');
      return reconcilePayments(db, globalDb, paymentProvider, signal ? { signal } : {});
    case 'maintenance.gc_files':
      return gcFiles(db, globalDb, createWorkerObjectStore(), signal ? { signal } : {});
    case 'maintenance.redrive_dead_letter':
      // outbox_events and dlq_jobs are global dispatcher tables too.
      return redriveDeadLetterEvents(globalDb, { limit: 100 });
    default:
      throw new Error(`maintenance_task_not_registered:${payload.eventType}`);
  }
}

export interface CreateWorkerProcessorOptions {
  /** Overrides provider construction (tests / degraded deployments). */
  paymentProvider?: PaymentProvider | null | undefined;
}

/** Build the single entrypoint used by every BullMQ consumer. */
export function createWorkerProcessor(
  db: DatabaseHandle,
  globalDb: DatabaseHandle = db,
  options: CreateWorkerProcessorOptions = {},
): QueueProcessor {
  const paymentProvider =
    options.paymentProvider !== undefined ? options.paymentProvider : createPaymentProvider();

  return async (
    queue: QueueName,
    payload: JobPayload,
    jobId: string,
    attempt?: { attemptsMade: number; maxAttempts: number } | undefined,
  ) => {
    if (payload.scope === 'global') {
      const start = Date.now();
      // Maintenance jobs do not go through `processJob`, so the deadline and its
      // abort signal must be applied here too (P1-5).
      const result = await runWithTimeout(
        (signal) => processGlobalMaintenance(db, globalDb, payload, paymentProvider, signal),
        queueConfig(queue).timeoutMs,
      );
      metrics.recordJobDuration(queue, Date.now() - start);
      return { deduped: false, result };
    }
    return processJob(db, jobId, payload, {
      queue,
      ...(attempt ? { attemptsMade: attempt.attemptsMade, maxAttempts: attempt.maxAttempts } : {}),
      handler: async (jobPayload, ctx: JobContext) => {
        const inner = payloadRecord(jobPayload);
        const contract = getEventContract(jobPayload.eventType);
        if (!contract || !isRegisteredEventType(jobPayload.eventType)) {
          throw new Error(`event_handler_not_registered:${jobPayload.eventType}`);
        }
        const payloadVersion = jobPayload.payloadVersion ?? 1;
        if (!supportsEventPayloadVersion(jobPayload.eventType, payloadVersion)) {
          throw new Error(
            `event_payload_version_unsupported:${jobPayload.eventType}:${payloadVersion}`,
          );
        }
        if (jobPayload.eventType === 'webhook.replayed') {
          const deliveryId = typeof inner.deliveryId === 'string' ? inner.deliveryId : null;
          if (!deliveryId) throw new Error('webhook_delivery_id_required');
          // Replays must compete for the same claim as the maintenance batch,
          // otherwise both paths POST the same delivery (P3-8).
          const claimToken = await claimWebhookDelivery(db, deliveryId, jobPayload.tenantId);
          if (!claimToken) {
            return { acknowledged: true, eventType: jobPayload.eventType, skipped: 'claimed' };
          }
          return deliverWebhook(db, deliveryId, jobPayload.tenantId, {
            claimToken,
            signal: ctx.signal,
          });
        }
        if (jobPayload.eventType === 'payment.created') {
          if (!paymentProvider) throw new Error('payment_provider_not_configured');
          return processPayment(db, jobPayload, paymentProvider, { signal: ctx.signal });
        }
        if (jobPayload.eventType === 'payment.reconciliation_required') {
          // The API emits this when a webhook event could not be applied (for
          // example an invalid transition). Resolve the attempt right away with
          // the provider instead of ACKing an event that had no effect.
          if (!paymentProvider) throw new Error('payment_provider_not_configured');
          const attemptId =
            typeof inner.attemptId === 'string' ? inner.attemptId : jobPayload.aggregateId;
          if (!attemptId) throw new Error('payment_attempt_id_required');
          const reconciled = await reconcilePayments(db, globalDb, paymentProvider, {
            attemptId,
            tenantId: jobPayload.tenantId,
            staleMs: 0,
            signal: ctx.signal,
          });
          return {
            eventType: jobPayload.eventType,
            reconciled: reconciled.reconciled,
            paid: reconciled.paid,
            failed: reconciled.failed,
            unknown: reconciled.unknown,
          };
        }
        // A `process` contract without an explicit handler must not be silently
        // discarded: fail so it is retried / dead-lettered and gets attention.
        if (contract.effect === 'process') {
          throw new Error(`event_handler_not_registered:${jobPayload.eventType}`);
        }
        metrics.recordJobDuration(queue, 0);
        return {
          acknowledged: true,
          eventType: jobPayload.eventType,
          reason: 'effect_already_committed',
        };
      },
    });
  };
}
