import { randomUUID } from 'node:crypto';
import { createAdminDatabase, createDatabase, sql, type DatabaseHandle } from '@platform/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorkerProcessor } from './consumer.js';
import { gcFiles } from './jobs/gcFiles.js';
import {
  OUTBOX_REDRIVE_LAST_ERROR_MAX_LENGTH,
  OUTBOX_REDRIVE_MAX_REPLAYS,
  redriveDeadLetterEvents,
} from './relay/outboxRelay.js';
import type { PaymentProvider } from './providers/paymentProvider.js';
import {
  GLOBAL_MAINTENANCE_TENANT_ID,
  deterministicJobId,
  type JobPayload,
  type QueueName,
} from './queues.js';

const enabled = process.env.RUN_WORKER_INTEGRATION === '1' && Boolean(process.env.DATABASE_URL);
const suite = enabled ? describe : describe.skip;

/**
 * B-16: run the maintenance jobs on the exact tuple production uses — the
 * `platform_app` handle for tenant work, `platform_worker` for the global
 * dispatcher — and assert row effects instead of adapter calls.
 *
 * This is the suite that fails when 0025's revokes are not honoured (B-01) or
 * when a statement binds an array with `= any(...)` (B-02).
 */
suite('tenant maintenance on the production role/handle tuple (B-01/B-02)', () => {
  let admin: DatabaseHandle;
  let database: DatabaseHandle;
  let relayDatabase: DatabaseHandle;
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const ids = {
    branchA: '',
    productA: '',
    branchB: '',
    productB: '',
    expiredA: '',
    expiredB: '',
    paidOrder: '',
    paidReservation: '',
    attempt: '',
    fileA: '',
    fileB: '',
    deadEvent: '',
    deadAggregate: '',
    deadJobId: '',
  };

  const provider: PaymentProvider = {
    async charge() {
      throw new Error('unexpected_charge');
    },
    async getStatus(providerRef) {
      return { providerRef, status: 'paid' };
    },
    async findByIdempotencyKey() {
      return null;
    },
  };

  function globalPayload(eventType: string): JobPayload {
    return {
      tenantId: GLOBAL_MAINTENANCE_TENANT_ID,
      aggregateId: `maintenance:${eventType}`,
      aggregateType: 'maintenance',
      eventType,
      eventId: `maintenance:${eventType}:integration`,
      scope: 'global',
      payload: { task: eventType.replace('maintenance.', '') },
    };
  }

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is required');
    admin = createAdminDatabase(connectionString, { maxConnections: 2 });
    // Same shapes as apps/worker/src/main.ts: the tenant handle the API uses
    // and the dedicated global dispatcher handle.
    database = createDatabase(connectionString, {
      role: process.env.DATABASE_ROLE ?? 'platform_app',
      maxConnections: 4,
    });
    relayDatabase = createDatabase(connectionString, {
      role: process.env.WORKER_DATABASE_ROLE ?? 'platform_worker',
      maxConnections: 2,
    });

    await admin.db.execute(sql`
      insert into organizations (id, slug, name)
      values (${tenantA}::uuid, ${`maintenance-a-${tenantA}`}, 'Maintenance A'),
             (${tenantB}::uuid, ${`maintenance-b-${tenantB}`}, 'Maintenance B')
    `);
    const branches = await admin.db.execute<{ id: string; tenant_id: string }>(sql`
      insert into branches (tenant_id, slug, name)
      values (${tenantA}::uuid, 'main', 'A'),
             (${tenantB}::uuid, 'main', 'B')
      returning id, tenant_id
    `);
    ids.branchA = branches.find((row) => row.tenant_id === tenantA)!.id;
    ids.branchB = branches.find((row) => row.tenant_id === tenantB)!.id;
    const products = await admin.db.execute<{ id: string; tenant_id: string }>(sql`
      insert into products (tenant_id, sku, name)
      values (${tenantA}::uuid, 'SKU-MAINT-A', 'A'),
             (${tenantB}::uuid, 'SKU-MAINT-B', 'B')
      returning id, tenant_id
    `);
    ids.productA = products.find((row) => row.tenant_id === tenantA)!.id;
    ids.productB = products.find((row) => row.tenant_id === tenantB)!.id;
    await admin.db.execute(sql`
      insert into stock_per_branch (tenant_id, branch_id, product_id, available)
      values (${tenantA}::uuid, ${ids.branchA}::uuid, ${ids.productA}::uuid, 10),
             (${tenantB}::uuid, ${ids.branchB}::uuid, ${ids.productB}::uuid, 20)
    `);

    const expired = await admin.db.execute<{ id: string; tenant_id: string }>(sql`
      insert into inventory_reservations (tenant_id, branch_id, product_id, quantity, status, expires_at)
      values (${tenantA}::uuid, ${ids.branchA}::uuid, ${ids.productA}::uuid, 2, 'active', now() - interval '1 minute'),
             (${tenantB}::uuid, ${ids.branchB}::uuid, ${ids.productB}::uuid, 2, 'active', now() - interval '1 minute')
      returning id, tenant_id
    `);
    ids.expiredA = expired.find((row) => row.tenant_id === tenantA)!.id;
    ids.expiredB = expired.find((row) => row.tenant_id === tenantB)!.id;

    const orders = await admin.db.execute<{ id: string }>(sql`
      insert into orders (tenant_id, branch_id, status, amount_cents, currency)
      values (${tenantA}::uuid, ${ids.branchA}::uuid, 'pending_payment', 1000, 'USD')
      returning id
    `);
    ids.paidOrder = orders[0]!.id;
    const paidReservations = await admin.db.execute<{ id: string }>(sql`
      insert into inventory_reservations
        (tenant_id, branch_id, product_id, quantity, status, expires_at, order_id)
      values (${tenantA}::uuid, ${ids.branchA}::uuid, ${ids.productA}::uuid, 1, 'active',
              now() + interval '10 minutes', ${ids.paidOrder}::uuid)
      returning id
    `);
    ids.paidReservation = paidReservations[0]!.id;
    const attempts = await admin.db.execute<{ id: string }>(sql`
      insert into payment_attempts
        (tenant_id, order_id, provider_key, status, provider_ref, amount_cents, currency, updated_at)
      values (${tenantA}::uuid, ${ids.paidOrder}::uuid, ${`maint-${tenantA.slice(0, 8)}`},
              'unknown', 'pi_integration_maintenance', 1000, 'USD', now() - interval '10 minutes')
      returning id
    `);
    ids.attempt = attempts[0]!.id;

    const files = await admin.db.execute<{ id: string; key: string }>(sql`
      insert into files (tenant_id, key, filename, content_type, size_expected, status, expires_at)
      values (${tenantA}::uuid, ${`tenants/${tenantA}/a.txt`}, 'a.txt', 'text/plain', 10, 'pending', now() - interval '1 minute'),
             (${tenantB}::uuid, ${`tenants/${tenantB}/b.txt`}, 'b.txt', 'text/plain', 10, 'pending', now() - interval '1 minute')
      returning id, key
    `);
    ids.fileA = files.find((row) => row.key === `tenants/${tenantA}/a.txt`)!.id;
    ids.fileB = files.find((row) => row.key === `tenants/${tenantB}/b.txt`)!.id;

    ids.deadAggregate = randomUUID();
    const deadEvents = await admin.db.execute<{ id: string }>(sql`
      insert into outbox_events
        (tenant_id, aggregate_type, aggregate_id, event_type, payload, status, attempts)
      values (${tenantA}::uuid, 'order', ${ids.deadAggregate}::uuid, 'order.created', '{}'::jsonb,
              'dead_letter', 9)
      returning id
    `);
    ids.deadEvent = deadEvents[0]!.id;
    ids.deadJobId = deterministicJobId(tenantA, ids.deadAggregate, 'order.created', ids.deadEvent);
    // Real DLQ payloads carry the outbox event id; the redrive bound joins on
    // it (B-40).
    const deadDlqPayload = JSON.stringify({
      tenantId: tenantA,
      aggregateId: ids.deadAggregate,
      aggregateType: 'order',
      eventType: 'order.created',
      eventId: ids.deadEvent,
      payload: {},
    });
    await admin.db.execute(sql`
      insert into dlq_jobs (job_id, tenant_id, queue, payload, cause, attempts)
      values (${ids.deadJobId}, ${tenantA}::uuid, 'orders', ${deadDlqPayload}::jsonb, 'integration_dead', 9)
    `);
  });

  afterAll(async () => {
    if (admin) {
      // inventory_movements is append-only: disable triggers only for cleanup.
      try {
        await admin.db.transaction(async (tx) => {
          await tx.execute(sql`set local session_replication_role = replica`);
          await tx.execute(
            sql`delete from inventory_movements where tenant_id in (${tenantA}::uuid, ${tenantB}::uuid)`,
          );
          await tx.execute(
            sql`delete from inventory_reservations where tenant_id in (${tenantA}::uuid, ${tenantB}::uuid)`,
          );
          await tx.execute(
            sql`delete from stock_per_branch where tenant_id in (${tenantA}::uuid, ${tenantB}::uuid)`,
          );
          await tx.execute(
            sql`delete from products where tenant_id in (${tenantA}::uuid, ${tenantB}::uuid)`,
          );
          await tx.execute(
            sql`delete from payment_attempts where tenant_id in (${tenantA}::uuid, ${tenantB}::uuid)`,
          );
          await tx.execute(
            sql`delete from files where tenant_id in (${tenantA}::uuid, ${tenantB}::uuid)`,
          );
          await tx.execute(
            sql`delete from dlq_jobs where tenant_id in (${tenantA}::uuid, ${tenantB}::uuid)`,
          );
          await tx.execute(
            sql`delete from outbox_events where tenant_id in (${tenantA}::uuid, ${tenantB}::uuid)`,
          );
          await tx.execute(
            sql`delete from orders where tenant_id in (${tenantA}::uuid, ${tenantB}::uuid)`,
          );
          await tx.execute(
            sql`delete from branches where tenant_id in (${tenantA}::uuid, ${tenantB}::uuid)`,
          );
          await tx.execute(
            sql`delete from organizations where id in (${tenantA}::uuid, ${tenantB}::uuid)`,
          );
        });
      } catch {
        // Unprivileged test database: leave the audit trail behind.
      }
      await admin.close();
    }
    if (database) await database.close();
    if (relayDatabase) await relayDatabase.close();
  });

  it('expires due reservations for every tenant and releases their stock', async () => {
    const processor = createWorkerProcessor(database, relayDatabase, { paymentProvider: provider });
    const result = (await processor(
      'generic' as QueueName,
      globalPayload('maintenance.expire_reservations'),
      'maintenance-expire-integration',
    )) as { result: { expiredCount: number } };

    expect(result.result.expiredCount).toBeGreaterThanOrEqual(2);

    const reservations = await admin.db.execute<{
      id: string;
      status: string;
      tenant_id: string;
    }>(sql`
      select id, status, tenant_id
      from inventory_reservations
      where id in (${ids.expiredA}::uuid, ${ids.expiredB}::uuid)
      order by id
    `);
    expect(reservations.map((row) => row.status)).toEqual(['expired', 'expired']);

    const stock = await admin.db.execute<{ tenant_id: string; available: number }>(sql`
      select tenant_id, available
      from stock_per_branch
      where tenant_id in (${tenantA}::uuid, ${tenantB}::uuid)
      order by tenant_id
    `);
    const byTenant = new Map(stock.map((row) => [row.tenant_id, Number(row.available)]));
    expect(byTenant.get(tenantA)).toBe(12);
    expect(byTenant.get(tenantB)).toBe(22);

    // The reservation linked to the still-unpaid order is not released.
    const linked = await admin.db.execute<{ status: string }>(sql`
      select status from inventory_reservations where id = ${ids.paidReservation}::uuid
    `);
    expect(linked[0]?.status).toBe('active');
  });

  it('reconciles a stale attempt as platform_app and settles its order', async () => {
    const processor = createWorkerProcessor(database, relayDatabase, { paymentProvider: provider });
    const result = (await processor(
      'generic' as QueueName,
      globalPayload('maintenance.reconcile_payments'),
      'maintenance-reconcile-integration',
    )) as { result: { reconciled: number; paid: number } };

    expect(result.result.reconciled).toBeGreaterThanOrEqual(1);
    expect(result.result.paid).toBeGreaterThanOrEqual(1);

    const attempts = await admin.db.execute<{ status: string }>(sql`
      select status from payment_attempts where id = ${ids.attempt}::uuid
    `);
    expect(attempts[0]?.status).toBe('paid');
    const orders = await admin.db.execute<{ status: string }>(sql`
      select status from orders where id = ${ids.paidOrder}::uuid
    `);
    expect(orders[0]?.status).toBe('paid');
    const reservations = await admin.db.execute<{ status: string }>(sql`
      select status from inventory_reservations where id = ${ids.paidReservation}::uuid
    `);
    expect(reservations[0]?.status).toBe('consumed');
    const outbox = await admin.db.execute<{ event_type: string }>(sql`
      select event_type from outbox_events
      where tenant_id = ${tenantA}::uuid and aggregate_id = ${ids.paidOrder}::uuid
        and event_type = 'order.paid'
    `);
    expect(outbox).toHaveLength(1);
  });

  it('marks expired file rows as platform_app after deleting their objects', async () => {
    const processor = createWorkerProcessor(database, relayDatabase, { paymentProvider: provider });
    await processor(
      'generic' as QueueName,
      globalPayload('maintenance.gc_files'),
      'maintenance-gc-integration',
    );
    const marked = await admin.db.execute<{ id: string; status: string }>(sql`
      select id, status from files
      where id in (${ids.fileA}::uuid, ${ids.fileB}::uuid)
      order by id
    `);
    expect(marked.map((row) => row.status)).toEqual(['expired', 'expired']);

    // The same handle tuple with a recording object store proves the row is
    // marked only after the object delete succeeds.
    const fileKey = `tenants/${tenantA}/late.txt`;
    const late = await admin.db.execute<{ id: string }>(sql`
      insert into files (tenant_id, key, filename, content_type, size_expected, status, expires_at)
      values (${tenantA}::uuid, ${fileKey}, 'late.txt', 'text/plain', 10, 'pending',
              now() - interval '1 minute')
      returning id
    `);
    const deleted: string[] = [];
    const result = await gcFiles(database, relayDatabase, {
      deleteObject: async (key) => {
        deleted.push(key);
      },
    });
    expect(deleted).toContain(fileKey);
    expect(result.deletedCount).toBeGreaterThanOrEqual(1);
    const lateFile = await admin.db.execute<{ status: string }>(sql`
      select status from files where id = ${late[0]!.id}::uuid
    `);
    expect(lateFile[0]?.status).toBe('expired');
  });

  it('re-drives dead-letter events through the global worker role', async () => {
    const processor = createWorkerProcessor(database, relayDatabase, { paymentProvider: provider });
    const result = (await processor(
      'generic' as QueueName,
      globalPayload('maintenance.redrive_dead_letter'),
      'maintenance-redrive-integration',
    )) as { result: { redriven: number; ids: string[] } };

    expect(result.result.redriven).toBeGreaterThanOrEqual(1);
    expect(result.result.ids).toContain(ids.deadEvent);

    const events = await admin.db.execute<{ status: string }>(sql`
      select status from outbox_events where id = ${ids.deadEvent}::uuid
    `);
    expect(events[0]?.status).toBe('pending');
    const dlq = await admin.db.execute<{ status: string }>(sql`
      select status from dlq_jobs where job_id = ${ids.deadJobId}
    `);
    expect(dlq[0]?.status).toBe('replayed');
  });

  it('stops re-driving an event whose DLQ replay budget is exhausted (B-40)', async () => {
    const aggregateId = randomUUID();
    const event = (
      await admin.db.execute<{ id: string }>(sql`
        insert into outbox_events
          (tenant_id, aggregate_type, aggregate_id, event_type, payload, status, attempts)
        values (${tenantA}::uuid, 'order', ${aggregateId}::uuid, 'order.created', '{}'::jsonb,
                'dead_letter', 9)
        returning id
      `)
    )[0]!;
    const jobId = deterministicJobId(tenantA, aggregateId, 'order.created', event.id);
    await admin.db.execute(sql`
      insert into dlq_jobs (job_id, tenant_id, queue, payload, cause, attempts, replay_count)
      values (${jobId}, ${tenantA}::uuid, 'orders',
              ${JSON.stringify({
                tenantId: tenantA,
                aggregateId,
                aggregateType: 'order',
                eventType: 'order.created',
                eventId: event.id,
                payload: {},
              })}::jsonb,
              'poison', 9, ${OUTBOX_REDRIVE_MAX_REPLAYS})
    `);

    const result = await redriveDeadLetterEvents(relayDatabase, {
      tenantId: tenantA,
      limit: 100,
    });

    expect(result.ids).not.toContain(event.id);
    const events = await admin.db.execute<{ status: string }>(sql`
      select status from outbox_events where id = ${event.id}::uuid
    `);
    expect(events[0]?.status).toBe('dead_letter');
  });

  it('caps the redrive marker it prepends to last_error (B-40)', async () => {
    const aggregateId = randomUUID();
    const longError = 'x'.repeat(800);
    const event = (
      await admin.db.execute<{ id: string }>(sql`
        insert into outbox_events
          (tenant_id, aggregate_type, aggregate_id, event_type, payload, status, attempts, last_error)
        values (${tenantA}::uuid, 'order', ${aggregateId}::uuid, 'order.created', '{}'::jsonb,
                'dead_letter', 9, ${longError})
        returning id
      `)
    )[0]!;
    const jobId = deterministicJobId(tenantA, aggregateId, 'order.created', event.id);
    await admin.db.execute(sql`
      insert into dlq_jobs (job_id, tenant_id, queue, payload, cause, attempts)
      values (${jobId}, ${tenantA}::uuid, 'orders',
              ${JSON.stringify({
                tenantId: tenantA,
                aggregateId,
                aggregateType: 'order',
                eventType: 'order.created',
                eventId: event.id,
                payload: {},
              })}::jsonb,
              'long_error', 9)
    `);

    const result = await redriveDeadLetterEvents(relayDatabase, {
      tenantId: tenantA,
      limit: 100,
    });
    expect(result.ids).toContain(event.id);

    const events = await admin.db.execute<{ last_error: string }>(sql`
      select last_error from outbox_events where id = ${event.id}::uuid
    `);
    expect(events[0]?.last_error.startsWith('redrive:')).toBe(true);
    expect(events[0]?.last_error.length).toBe(OUTBOX_REDRIVE_LAST_ERROR_MAX_LENGTH);
  });
});
