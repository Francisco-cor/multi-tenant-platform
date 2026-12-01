import { sql, writeOutboxEvent } from '@platform/db';
import type { DatabaseHandle } from '@platform/db';
import { canTransition } from '@platform/domain';
import { metrics } from '@platform/observability';
import type { PaymentProvider } from '../providers/paymentProvider.js';
import { dueTenantIds, workerTenantTransaction } from '../tenant-db.js';
import { consumeOrderReservations } from './expireReservations.js';

export interface ReconcileResult {
  reconciled: number;
  paid: number;
  failed: number;
  unknown: number;
  durationMs: number;
}

export interface ReconcileOptions {
  batchSize?: number;
  staleMs?: number;
  now?: (() => Date) | undefined;
  signal?: AbortSignal | undefined;
  /**
   * Resolve one attempt immediately. Used by the `payment.reconciliation_required`
   * handler: a webhook event the API could not apply must not wait for the
   * stale sweep, and a terminal `failed` attempt may still be a late capture.
   */
  attemptId?: string | undefined;
  /** Required with `attemptId` so a single-attempt reconciliation stays tenant-scoped. */
  tenantId?: string | undefined;
}

interface TenantReconcileResult extends ReconcileResult {
  /** Open pending/unknown attempts left in the tenant (gauge input). */
  openPending: number;
  openUnknown: number;
}

/** How often a permanently-unknown attempt is re-polled. */
const UNKNOWN_REPOLL_SQL = sql`and (last_error is null or last_error not like 'reconciled:unknown%' or updated_at < now() - interval '1 hour')`;

/**
 * Reconciles stale pending/unknown payment_attempts for **one** tenant.
 *
 * Runs inside tenant transactions opened as `platform_app`
 * (`workerTenantTransaction`), so `app.tenant_id` and RLS apply and
 * `platform_worker` no longer needs rights on `payment_attempts`.
 *
 * - Rows are claimed with a short reconciliation lease (`last_error` marker)
 *   before any provider call, so replicas do not reconcile the same row
 *   concurrently (P2-8).
 * - A persisted `provider_ref` is polled with `getStatus`; without one the
 *   provider is queried by idempotency key. The provider key is never used as a
 *   PaymentIntent id (P1-4).
 * - `unknown` rows are re-polled at most hourly and do not emit an outbox event
 *   on every pass.
 * - A recovered payment emits `order.paid` (the subscribed event) and consumes
 *   the order's reservations (P1-8, P2-12).
 */
async function reconcileTenantPayments(
  db: DatabaseHandle,
  tenantId: string,
  provider: PaymentProvider,
  options: ReconcileOptions,
): Promise<TenantReconcileResult> {
  const batchSize = options.batchSize ?? 100;
  const staleMs = options.staleMs ?? 5 * 60 * 1000;
  const now = options.now?.() ?? new Date();
  const start = Date.now();
  const staleIso = new Date(now.getTime() - staleMs).toISOString();

  const attemptId = options.attemptId;
  // A targeted reconciliation is driven by an emitted event, not by staleness,
  // and must include `failed` so a late capture can be compensated.
  const targetScope = attemptId ? sql`and id=${attemptId}::uuid` : sql``;
  const statusScope = attemptId ? sql`('pending','unknown','failed')` : sql`('pending','unknown')`;
  const staleScope = attemptId ? sql`` : sql`and updated_at < ${staleIso}::timestamptz`;

  const batch = await workerTenantTransaction(
    db,
    tenantId,
    'maintenance:reconcile_payments',
    (tx) =>
      tx.execute<{
        id: string;
        tenant_id: string;
        order_id: string;
        provider_key: string;
        status: string;
        provider_ref: string | null;
        payment_method_id: string | null;
        amount_cents: number;
        currency: string;
        updated_at: string;
        last_error: string | null;
      }>(sql`
      select id, tenant_id, order_id, provider_key, status, provider_ref, payment_method_id,
             amount_cents, currency, updated_at, last_error
      from payment_attempts
      where tenant_id = ${tenantId}::uuid
        and status in ${statusScope} ${staleScope} ${targetScope}
        ${attemptId ? sql`` : UNKNOWN_REPOLL_SQL}
      order by updated_at
      limit ${batchSize}
      for update skip locked
    `),
  );

  // Exact open counts for the pending/unknown gauges. The sweep visits every
  // tenant that has an open attempt, so summing these per-tenant numbers
  // across the sweep preserves the previous global gauge.
  const open = await workerTenantTransaction(db, tenantId, 'maintenance:payment_metrics', (tx) =>
    tx.execute<{ status: string; count: string }>(sql`
      select status, count(*)::text as count
      from payment_attempts
      where tenant_id = ${tenantId}::uuid and status in ('pending','unknown')
      group by status
    `),
  );
  let openPending = 0;
  let openUnknown = 0;
  for (const row of open) {
    if (row.status === 'pending') openPending = Number(row.count);
    if (row.status === 'unknown') openUnknown = Number(row.count);
  }

  if (batch.length === 0) {
    return {
      reconciled: 0,
      paid: 0,
      failed: 0,
      unknown: 0,
      durationMs: Date.now() - start,
      openPending,
      openUnknown,
    };
  }

  let paid = 0;
  let failed = 0;
  let unknown = 0;

  for (const row of batch) {
    const attemptId = row.id;
    const orderId = row.order_id;
    const providerKey = row.provider_key;
    const providerRef = row.provider_ref;
    const previousError = row.last_error;

    // Claim the row for this pass. A crashed reconciler releases it after 2 min.
    const claimed = await workerTenantTransaction(
      db,
      tenantId,
      'maintenance:reconcile_payments',
      (tx) =>
        tx.execute<{ id: string }>(sql`
          update payment_attempts
          set last_error='reconciling:' || now()::text, updated_at=now()
          where id=${attemptId}::uuid and tenant_id=${tenantId}::uuid
            and status in ${statusScope}
            and (last_error is null or last_error not like 'reconciling:%' or updated_at < now() - interval '2 minutes')
          returning id
        `),
    );
    if (claimed.length === 0) continue;

    let providerStatus: string;
    let resolvedRef: string | null = providerRef;
    try {
      if (providerRef) {
        const res = await provider.getStatus(providerRef, options.signal);
        providerStatus = res.status;
        resolvedRef = res.providerRef ?? providerRef;
      } else {
        const found = await provider.findByIdempotencyKey(providerKey, options.signal);
        if (found) {
          providerStatus = found.status;
          resolvedRef = found.providerRef;
        } else if (row.payment_method_id) {
          // No charge exists yet at the provider: re-issue with the same
          // idempotency key so a lost original request is completed exactly once.
          const charged = await provider.charge(
            {
              amountCents: row.amount_cents,
              currency: row.currency,
              idempotencyKey: providerKey,
              orderId,
              tenantId,
              paymentMethodId: row.payment_method_id,
            },
            options.signal,
          );
          providerStatus = charged.status;
          resolvedRef = charged.providerRef;
        } else {
          providerStatus = 'unknown';
        }
      }
    } catch {
      providerStatus = 'unknown';
    }

    const target =
      providerStatus === 'paid' ? 'paid' : providerStatus === 'failed' ? 'failed' : 'unknown';

    await workerTenantTransaction(db, tenantId, 'maintenance:reconcile_payments', async (tx) => {
      const currentRows = await tx.execute<{ status: string; last_error: string | null }>(sql`
          select status, last_error from payment_attempts where id=${attemptId}::uuid and tenant_id=${tenantId}::uuid for update
        `);
      const current = currentRows[0];
      if (!current) return;
      const cur = current.status;
      // `paid` is final: a stale/conflicting provider answer never downgrades it.
      if (cur === 'paid') return;
      if (cur === target && target !== 'unknown') {
        // The claim overwrote last_error with the lease marker; restore the
        // audit value when the provider confirms the same terminal `failed`.
        if (target === 'failed') {
          await tx.execute(sql`
              update payment_attempts set last_error=${previousError ?? 'reconciled:failed'}
              where id=${attemptId}::uuid and tenant_id=${tenantId}::uuid
            `);
        }
        return;
      }
      if (cur !== target && !canTransition(cur as never, target as never)) {
        // Do not leave the row wearing this pass's lease marker when the
        // provider answer cannot be applied.
        if (previousError !== null) {
          await tx.execute(sql`
              update payment_attempts set last_error=${previousError}
              where id=${attemptId}::uuid and tenant_id=${tenantId}::uuid
            `);
        }
        return;
      }
      const compensating = cur === 'failed' && target === 'paid';

      const newError =
        target === 'unknown'
          ? previousError && previousError.startsWith('reconciled:unknown')
            ? previousError
            : 'reconciled:unknown'
          : compensating
            ? 'paid_after_failure'
            : `reconciled:${providerStatus}`;

      await tx.execute(sql`
          update payment_attempts
          set status=${target}, provider_ref=coalesce(${resolvedRef}, provider_ref),
              updated_at=now(), last_error=${newError}
          where id=${attemptId}::uuid and tenant_id=${tenantId}::uuid
        `);

      if (target === 'paid') {
        // A compensating capture must also rescue an order already marked failed.
        await tx.execute(sql`
            update orders set status='paid', updated_at=now()
            where id=${orderId}::uuid and tenant_id=${tenantId}::uuid
          `);
        await consumeOrderReservations(tx, { tenantId, orderId });
        await writeOutboxEvent(tx, {
          tenantId,
          aggregateType: 'payment',
          aggregateId: attemptId,
          eventType: compensating ? 'payment.paid_after_failure' : 'payment.reconciled_paid',
          payload: {
            attemptId,
            orderId,
            providerKey,
            providerRef: resolvedRef,
            status: target,
            compensating,
          },
        });
        await writeOutboxEvent(tx, {
          tenantId,
          aggregateType: 'order',
          aggregateId: orderId,
          eventType: compensating ? 'order.paid_after_failure' : 'order.paid',
          payload: {
            orderId,
            attemptId,
            providerRef: resolvedRef,
            reconciled: true,
            compensating,
          },
        });
        if (compensating) metrics.recordAudit('payment.paid_after_failure');
      } else if (target === 'failed') {
        await tx.execute(sql`
            update orders set status='failed', updated_at=now()
            where id=${orderId}::uuid and tenant_id=${tenantId}::uuid and status='pending_payment'
          `);
        await writeOutboxEvent(tx, {
          tenantId,
          aggregateType: 'payment',
          aggregateId: attemptId,
          eventType: 'payment.reconciled_failed',
          payload: { attemptId, orderId, providerKey, providerRef: resolvedRef, status: target },
        });
      } else {
        // Emit at most one unknown event per attempt: a permanently unknown row
        // must not generate an outbox row (and a queue job) every minute.
        if (!previousError?.startsWith('reconciled:unknown')) {
          await writeOutboxEvent(tx, {
            tenantId,
            aggregateType: 'payment',
            aggregateId: attemptId,
            eventType: 'payment.reconciled_unknown',
            payload: { attemptId, orderId, providerKey },
          });
        }
      }
    });

    if (target === 'paid') paid++;
    else if (target === 'failed') failed++;
    else unknown++;
  }

  return {
    reconciled: batch.length,
    paid,
    failed,
    unknown,
    durationMs: Date.now() - start,
    openPending,
    openUnknown,
  };
}

/**
 * Sweep payment reconciliation across tenants.
 *
 * A targeted call (`attemptId` + `tenantId`) reconciles just that tenant.
 * Otherwise the SECURITY DEFINER helper lists the tenants with open attempts
 * and each one is reconciled as `platform_app` inside a tenant transaction;
 * `platform_worker` never reads `payment_attempts` itself (B-01).
 */
export async function reconcilePayments(
  db: DatabaseHandle,
  globalDb: DatabaseHandle,
  provider: PaymentProvider,
  options: ReconcileOptions = {},
): Promise<ReconcileResult> {
  const attemptId = options.attemptId;
  if (attemptId) {
    if (!options.tenantId) throw new Error('reconcile_tenant_required');
    const result = await reconcileTenantPayments(db, options.tenantId, provider, options);
    return {
      reconciled: result.reconciled,
      paid: result.paid,
      failed: result.failed,
      unknown: result.unknown,
      durationMs: result.durationMs,
    };
  }

  const start = Date.now();
  let reconciled = 0;
  let paid = 0;
  let failed = 0;
  let unknown = 0;
  let openPending = 0;
  let openUnknown = 0;
  let aborted = false;
  for (const tenantId of await dueTenantIds(globalDb, 'reconcile_payments')) {
    if (options.signal?.aborted) {
      aborted = true;
      break;
    }
    const result = await reconcileTenantPayments(db, tenantId, provider, options);
    reconciled += result.reconciled;
    paid += result.paid;
    failed += result.failed;
    unknown += result.unknown;
    openPending += result.openPending;
    openUnknown += result.openUnknown;
  }

  // Best effort like the previous global refresh; skip it when the sweep was
  // cut short so a partial sum cannot overwrite the gauge with a lower value.
  if (!aborted) {
    metrics.recordPaymentPending(openPending);
    metrics.recordPaymentUnknown(openUnknown);
  }

  return { reconciled, paid, failed, unknown, durationMs: Date.now() - start };
}

/**
 * Loop until no more stale rows (catch up after downtime)
 */
export async function reconcileUntilEmpty(
  db: DatabaseHandle,
  globalDb: DatabaseHandle,
  provider: PaymentProvider,
  options: { maxBatches?: number } = {},
): Promise<ReconcileResult> {
  const max = options.maxBatches ?? 10;
  const total = { reconciled: 0, paid: 0, failed: 0, unknown: 0, durationMs: 0 };
  const start = Date.now();
  for (let i = 0; i < max; i++) {
    const r = await reconcilePayments(db, globalDb, provider);
    total.reconciled += r.reconciled;
    total.paid += r.paid;
    total.failed += r.failed;
    total.unknown += r.unknown;
    if (r.reconciled === 0) break;
  }
  total.durationMs = Date.now() - start;
  return total;
}
