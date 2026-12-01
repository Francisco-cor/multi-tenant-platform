import { sql } from '@platform/db';
import type { DatabaseExecutor, DatabaseHandle } from '@platform/db';
import { dueTenantIds, workerTenantTransaction } from '../tenant-db.js';
import { workerMetrics } from '../worker-metrics.js';

export interface ExpireReservationsResult {
  expiredCount: number;
  skippedPaidCount: number;
  durationMs: number;
}

/** Reservations consumed through the correlation fallback (API link missing). */
export interface ConsumeReservationsResult {
  consumed: number;
  /** True when the reservations were matched by request correlation, not `order_id`. */
  fallback: boolean;
}

/**
 * Consume the active reservations of a paid order.
 *
 * Idempotent by construction: only `active` rows transition, and the movement
 * row is inserted only when its `consume:<reservation>` correlation id is not
 * present yet. Safe to call from every payment path (paid, recovered, replayed).
 *
 * The API is expected to populate `inventory_reservations.order_id` at
 * checkout. Until it does, a paid order would silently leave its holds active
 * and expiry would release the stock after the sale, so a bounded fallback also
 * consumes unlinked reservations whose `inventory.reserved` movement shares the
 * `order.created` outbox correlation id (same checkout request, same branch).
 */
export async function consumeOrderReservations(
  tx: DatabaseExecutor,
  input: { tenantId: string; orderId: string },
): Promise<number> {
  const direct = await tx.execute<{
    id: string;
    branch_id: string;
    product_id: string;
    quantity: number;
  }>(sql`
    update inventory_reservations
    set status='consumed', updated_at=now()
    where tenant_id=${input.tenantId}::uuid
      and order_id=${input.orderId}::uuid
      and status='active'
    returning id, branch_id, product_id, quantity
  `);

  let consumed = direct;
  let fallback = false;
  if (consumed.length === 0) {
    consumed = await tx.execute<{
      id: string;
      branch_id: string;
      product_id: string;
      quantity: number;
    }>(sql`
      update inventory_reservations r
      set status='consumed', order_id=${input.orderId}::uuid, updated_at=now()
      where r.tenant_id=${input.tenantId}::uuid
        and r.order_id is null
        and r.status='active'
        and r.branch_id = (
          select o.branch_id from orders o
          where o.id=${input.orderId}::uuid and o.tenant_id=${input.tenantId}::uuid
        )
        and exists (
          select 1
          from inventory_movements m
          join outbox_events ev
            on ev.tenant_id = m.tenant_id
           and ev.correlation_id = m.correlation_id
           and ev.aggregate_type = 'order'
           and ev.aggregate_id = ${input.orderId}::uuid
           and ev.event_type = 'order.created'
          where m.tenant_id = r.tenant_id
            and m.branch_id = r.branch_id
            and m.product_id = r.product_id
            and m.reason = 'reserve'
        )
      returning r.id, r.branch_id, r.product_id, r.quantity
    `);
    fallback = consumed.length > 0;
    if (fallback) workerMetrics.increment('reservation_order_link_fallback_total', consumed.length);
  }

  for (const reservation of consumed) {
    const correlationId = `consume:${reservation.id}`;
    await tx.execute(sql`
      insert into inventory_movements (tenant_id, branch_id, product_id, delta, reason, correlation_id)
      select ${input.tenantId}::uuid, ${reservation.branch_id}::uuid, ${reservation.product_id}::uuid, 0, 'consume', ${correlationId}
      where not exists (
        select 1 from inventory_movements where correlation_id = ${correlationId}
      )
    `);
  }
  return consumed.length;
}

/**
 * Expire the due reservations of **one** tenant.
 *
 * Runs inside a tenant transaction opened by the caller (`workerTenantTransaction`),
 * so `app.tenant_id` and RLS apply. `FOR UPDATE SKIP LOCKED` keeps concurrent
 * sweeps from double-processing the same rows; the expiry movement is keyed by
 * `expire:<reservation>` so a retried tick cannot double-credit stock.
 *
 * Reservations belonging to an order that is already `paid` are never expired:
 * returning their stock would oversell units the customer already bought
 * (P1-8). They are consumed on the payment path instead.
 */
export async function expireTenantReservations(
  tx: DatabaseExecutor,
  tenantId: string,
  options: { batchSize?: number; now?: Date } = {},
): Promise<{ expiredCount: number; skippedPaidCount: number }> {
  const batchSize = options.batchSize ?? 100;
  const now = options.now ?? new Date();

  const expired = await tx.execute<{
    id: string;
    tenant_id: string;
    branch_id: string;
    product_id: string;
    quantity: number;
  }>(sql`
    select r.id, r.tenant_id, r.branch_id, r.product_id, r.quantity
    from inventory_reservations r
    left join orders o
      on o.id = r.order_id and o.tenant_id = r.tenant_id
    where r.tenant_id = ${tenantId}::uuid
      and r.status = 'active'
      and r.expires_at <= ${now.toISOString()}::timestamptz
      and (o.status is null or o.status <> 'paid')
    order by r.expires_at
    limit ${batchSize}
    for update of r skip locked
  `);

  const ids = expired.map((r) => r.id);

  if (ids.length > 0) {
    // Mark as expired. Bind an IN list: Drizzle serialises a JS array
    // interpolation as a row tuple, so `= any(${ids}::uuid[])` compiles to
    // `any(($1,$2)::uuid[])` and always raises 42846.
    const idList = sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    await tx.execute(sql`
      update inventory_reservations
      set status = 'expired', updated_at = now()
      where tenant_id = ${tenantId}::uuid
        and id in (${idList})
        and status = 'active'
    `);
  }

  // Replenish stock per reservation and record movement (idempotent: one
  // movement per reservation id, so a retried tick cannot double-credit).
  for (const r of expired) {
    await tx.execute(sql`
      update stock_per_branch
      set available = available + ${r.quantity}, updated_at = now()
      where tenant_id = ${r.tenant_id}::uuid
        and branch_id = ${r.branch_id}::uuid
        and product_id = ${r.product_id}::uuid
    `);

    const correlationId = `expire:${r.id}`;
    await tx.execute(sql`
      insert into inventory_movements (tenant_id, branch_id, product_id, delta, reason, correlation_id)
      select ${r.tenant_id}::uuid, ${r.branch_id}::uuid, ${r.product_id}::uuid, ${r.quantity}, 'expired', ${correlationId}
      where not exists (
        select 1 from inventory_movements where correlation_id = ${correlationId}
      )
    `);
  }

  const skipped = await tx.execute<{ count: string }>(sql`
    select count(*)::text as count
    from inventory_reservations r
    join orders o on o.id = r.order_id and o.tenant_id = r.tenant_id
    where r.tenant_id = ${tenantId}::uuid
      and r.status = 'active'
      and r.expires_at <= ${now.toISOString()}::timestamptz
      and o.status = 'paid'
  `);

  return { expiredCount: expired.length, skippedPaidCount: Number(skipped[0]?.count ?? 0) };
}

/**
 * Sweep every tenant with expired reservations.
 *
 * `platform_worker` has no rights on `inventory_reservations` (0025), so the
 * sweep first asks the SECURITY DEFINER helper for the tenant ids and then
 * runs each tenant's unit through `workerTenantTransaction` on the
 * `platform_app` handle. Counters are summed across tenants.
 */
export async function expireReservations(
  db: DatabaseHandle,
  globalDb: DatabaseHandle,
  options: { batchSize?: number; now?: Date } = {},
): Promise<ExpireReservationsResult> {
  const start = Date.now();
  const now = options.now ?? new Date();
  const tenantOptions =
    options.batchSize === undefined ? { now } : { batchSize: options.batchSize, now };

  let expiredCount = 0;
  let skippedPaidCount = 0;
  for (const tenantId of await dueTenantIds(globalDb, 'expire_reservations')) {
    const result = await workerTenantTransaction(
      db,
      tenantId,
      'maintenance:expire_reservations',
      (tx) => expireTenantReservations(tx, tenantId, tenantOptions),
    );
    expiredCount += result.expiredCount;
    skippedPaidCount += result.skippedPaidCount;
  }

  return { expiredCount, skippedPaidCount, durationMs: Date.now() - start };
}

/**
 * Loop until no expired rows. Useful for catching up after downtime.
 */
export async function expireReservationsUntilEmpty(
  db: DatabaseHandle,
  globalDb: DatabaseHandle,
  options: { batchSize?: number; maxBatches?: number } = {},
): Promise<ExpireReservationsResult> {
  const maxBatches = options.maxBatches ?? 10;
  let total = 0;
  const start = Date.now();
  for (let i = 0; i < maxBatches; i++) {
    const opts = options.batchSize === undefined ? {} : { batchSize: options.batchSize };
    const r = await expireReservations(db, globalDb, opts);
    total += r.expiredCount;
    if (r.expiredCount === 0) break;
  }
  return { expiredCount: total, skippedPaidCount: 0, durationMs: Date.now() - start };
}
