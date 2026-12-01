import { randomUUID } from 'node:crypto';
import { sql, writeOutboxEvent } from '@platform/db';
import {
  createDatabase,
  withTenantTransaction,
  type DatabaseExecutor,
  type DatabaseHandle,
} from '@platform/db';
import type { StoreTenantContext } from './identity-store.js';
import {
  decodePageCursor,
  encodePageCursor,
  isAfterCursor,
  pageCursorBoundary,
} from './pagination.js';

export interface ProductRecord {
  [key: string]: unknown;
  id: string;
  tenantId: string;
  sku: string;
  name: string;
  active: boolean;
}

export interface StockRecord {
  [key: string]: unknown;
  tenantId: string;
  branchId: string;
  productId: string;
  available: number;
}

export interface ReservationRecord {
  [key: string]: unknown;
  id: string;
  tenantId: string;
  branchId: string;
  productId: string;
  quantity: number;
  status: 'active' | 'released' | 'consumed' | 'expired';
  expiresAt: number;
  createdAt: number;
  orderId?: string | null;
  createdBy: string;
  correlationId: string;
}

export interface ReserveInput {
  branchId: string;
  productId: string;
  quantity: number;
  correlationId: string;
  createdBy: string;
  expiresInMs?: number;
}

export interface StockListItem {
  [key: string]: unknown;
  productId: string;
  sku: string;
  name: string;
  branchId: string;
  available: number;
}

export interface InventoryStore {
  reserve(context: StoreTenantContext, input: ReserveInput): Promise<ReservationRecord>;
  getStock(
    context: StoreTenantContext,
    branchId: string,
    productId: string,
  ): Promise<StockRecord | null>;
  listReservations(
    context: StoreTenantContext,
    opts?: { limit?: number; cursor?: string },
  ): Promise<{ items: ReservationRecord[]; nextCursor: string | null }>;
  getReservation(
    context: StoreTenantContext,
    reservationId: string,
  ): Promise<ReservationRecord | null>;
  /** Link an active reservation to an order; throws `reservation_invalid` when it cannot. */
  linkOrder(context: StoreTenantContext, reservationId: string, orderId: string): Promise<void>;
  /** Release an active reservation and return its stock. */
  releaseReservation(
    context: StoreTenantContext,
    reservationId: string,
  ): Promise<ReservationRecord>;
  /** Consume an active reservation after a successful payment. */
  consumeReservation(
    context: StoreTenantContext,
    reservationId: string,
  ): Promise<ReservationRecord>;
  listStock(
    context: StoreTenantContext,
    branchId: string,
    options?: { q?: string | undefined; limit?: number | undefined; cursor?: string | undefined },
  ): Promise<{ items: StockListItem[]; nextCursor: string | null }>;
  // helpers for tests/seed
  upsertProduct(product: ProductRecord): Promise<void> | void;
  setStock(record: StockRecord): Promise<void> | void;
  close?(): Promise<void>;
}

const DEFAULT_RESERVATION_TTL_MS = 15 * 60 * 1000;

export class InMemoryInventoryStore implements InventoryStore {
  private readonly products = new Map<string, ProductRecord>();
  private readonly stock = new Map<string, StockRecord>();
  private readonly reservations = new Map<string, ReservationRecord>();

  constructor(seed = true) {
    if (seed) this.seedDemo();
  }

  private key(tenantId: string, branchId: string, productId: string) {
    return `${tenantId}:${branchId}:${productId}`;
  }

  private seedDemo() {
    const acmeTenant = 'tenant-acme';
    const contosoTenant = 'tenant-contoso';
    const acmeBranch = 'branch-acme-main';
    const contosoBranch = 'branch-contoso-main';

    const prodAcme: ProductRecord = {
      id: 'product-acme-1',
      tenantId: acmeTenant,
      sku: 'SKU-ACME-1',
      name: 'Acme Widget',
      active: true,
    };
    const prodContoso: ProductRecord = {
      id: 'product-contoso-1',
      tenantId: contosoTenant,
      sku: 'SKU-CONTOSO-1',
      name: 'Contoso Gadget',
      active: true,
    };
    this.products.set(prodAcme.id, prodAcme);
    this.products.set(prodContoso.id, prodContoso);
    this.stock.set(this.key(acmeTenant, acmeBranch, prodAcme.id), {
      tenantId: acmeTenant,
      branchId: acmeBranch,
      productId: prodAcme.id,
      available: 10,
    });
    this.stock.set(this.key(contosoTenant, contosoBranch, prodContoso.id), {
      tenantId: contosoTenant,
      branchId: contosoBranch,
      productId: prodContoso.id,
      available: 10,
    });
  }

  async upsertProduct(product: ProductRecord): Promise<void> {
    // Mirror the SQL upsert target `(tenant_id, sku)`: an existing SKU keeps
    // its original id, so callers cannot create a second product for the same
    // SKU by passing a fresh id. A conflicting primary key is an error in
    // Postgres and is rejected here too.
    const bySku = [...this.products.values()].find(
      (candidate) => candidate.tenantId === product.tenantId && candidate.sku === product.sku,
    );
    if (bySku) {
      this.products.set(bySku.id, {
        ...bySku,
        name: product.name,
        active: product.active,
      });
      return;
    }
    const byId = this.products.get(product.id);
    if (byId && (byId.tenantId !== product.tenantId || byId.sku !== product.sku)) {
      throw new Error('product_id_conflict');
    }
    this.products.set(product.id, product);
  }

  async setStock(record: StockRecord): Promise<void> {
    this.stock.set(this.key(record.tenantId, record.branchId, record.productId), record);
  }

  async getStock(
    context: StoreTenantContext,
    branchId: string,
    productId: string,
  ): Promise<StockRecord | null> {
    if (context.tenantId.includes('-') === false) {
      // simple check, but we allow
    }
    return this.stock.get(this.key(context.tenantId, branchId, productId)) ?? null;
  }

  async listReservations(
    context: StoreTenantContext,
    opts: { limit?: number; cursor?: string } = {},
  ): Promise<{ items: ReservationRecord[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(opts.limit ?? 25, 1), 100);
    const cursor = decodePageCursor(opts.cursor);
    const all = [...this.reservations.values()]
      .filter((reservation) => reservation.tenantId === context.tenantId)
      .sort((a, b) =>
        a.createdAt === b.createdAt ? b.id.localeCompare(a.id) : b.createdAt - a.createdAt,
      );
    const afterCursor = cursor
      ? all.filter((reservation) => isAfterCursor(reservation, cursor))
      : all;
    const items = afterCursor.slice(0, limit);
    const last = items[items.length - 1];
    const nextCursor =
      afterCursor.length > limit && last
        ? encodePageCursor({ createdAt: last.createdAt, id: last.id })
        : null;
    return { items, nextCursor };
  }

  async listStock(
    context: StoreTenantContext,
    branchId: string,
    options: {
      q?: string | undefined;
      limit?: number | undefined;
      cursor?: string | undefined;
    } = {},
  ): Promise<{ items: StockListItem[]; nextCursor: string | null }> {
    const q = options.q?.trim().toLowerCase();
    const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
    const all = [...this.stock.values()].filter(
      (s) => s.tenantId === context.tenantId && s.branchId === branchId,
    );
    const filtered = all
      .map((s) => {
        const product = this.products.get(s.productId);
        return product ? { stock: s, product } : null;
      })
      .filter((x): x is { stock: StockRecord; product: ProductRecord } => x !== null)
      .filter((x) => {
        if (!q) return true;
        return x.product.sku.toLowerCase().includes(q) || x.product.name.toLowerCase().includes(q);
      })
      .sort((a, b) => a.product.sku.localeCompare(b.product.sku));
    // Simple cursor: base64 of last sku
    let start = 0;
    if (options.cursor) {
      try {
        const decoded = Buffer.from(options.cursor, 'base64url').toString('utf8');
        const idx = filtered.findIndex((x) => x.product.sku === decoded);
        if (idx >= 0) start = idx + 1;
      } catch {
        // ignore
      }
    }
    const slice = filtered.slice(start, start + limit);
    const items: StockListItem[] = slice.map((x) => ({
      productId: x.product.id,
      sku: x.product.sku,
      name: x.product.name,
      branchId: x.stock.branchId,
      available: x.stock.available,
    }));
    const nextCursor =
      start + limit < filtered.length
        ? Buffer.from(filtered[start + limit - 1]!.product.sku).toString('base64url')
        : null;
    return { items, nextCursor };
  }

  // In-memory outbox for demo (mirrors Persistent transactional outbox)
  private readonly outbox: Array<{
    tenantId: string;
    aggregateId: string;
    eventType: string;
    payload: unknown;
  }> = [];

  async reserve(context: StoreTenantContext, input: ReserveInput): Promise<ReservationRecord> {
    if (input.quantity <= 0) throw new Error('quantity_invalid');
    // Validate product belongs to tenant
    const product = this.products.get(input.productId);
    if (!product || product.tenantId !== context.tenantId) {
      throw new Error('product_not_found');
    }
    // Validate branch: we rely on identity store branches; but for in-memory we accept any branchId that exists in that tenant's stock keys
    const stockKey = this.key(context.tenantId, input.branchId, input.productId);
    const stock = this.stock.get(stockKey);
    if (!stock) throw new Error('stock_not_found');
    // Atomic check: available >= qty
    if (stock.available < input.quantity) throw new Error('out_of_stock');
    stock.available -= input.quantity;
    this.stock.set(stockKey, stock);

    const reservation: ReservationRecord = {
      id: `res_${randomUUID()}`,
      tenantId: context.tenantId,
      branchId: input.branchId,
      productId: input.productId,
      quantity: input.quantity,
      status: 'active',
      expiresAt: Date.now() + (input.expiresInMs ?? DEFAULT_RESERVATION_TTL_MS),
      createdAt: Date.now(),
      createdBy: input.createdBy,
      correlationId: input.correlationId,
    };
    this.reservations.set(reservation.id, reservation);
    this.outbox.push({
      tenantId: context.tenantId,
      aggregateId: reservation.id,
      eventType: 'inventory.reserved',
      payload: {
        reservationId: reservation.id,
        productId: input.productId,
        quantity: input.quantity,
      },
    });
    return reservation;
  }

  async getReservation(
    context: StoreTenantContext,
    reservationId: string,
  ): Promise<ReservationRecord | null> {
    const reservation = this.reservations.get(reservationId);
    return reservation && reservation.tenantId === context.tenantId ? reservation : null;
  }

  async linkOrder(
    context: StoreTenantContext,
    reservationId: string,
    orderId: string,
  ): Promise<void> {
    const reservation = await this.getReservation(context, reservationId);
    if (!reservation || reservation.status !== 'active' || reservation.expiresAt <= Date.now()) {
      throw new Error('reservation_invalid');
    }
    reservation.orderId = orderId;
    this.reservations.set(reservation.id, reservation);
  }

  async releaseReservation(
    context: StoreTenantContext,
    reservationId: string,
  ): Promise<ReservationRecord> {
    const reservation = await this.getReservation(context, reservationId);
    if (!reservation) throw new Error('reservation_not_found');
    if (reservation.status !== 'active') throw new Error('reservation_transition_invalid');
    reservation.status = 'released';
    this.reservations.set(reservation.id, reservation);
    const stockKey = this.key(reservation.tenantId, reservation.branchId, reservation.productId);
    const stock = this.stock.get(stockKey);
    if (stock) {
      stock.available += reservation.quantity;
      this.stock.set(stockKey, stock);
    }
    return reservation;
  }

  async consumeReservation(
    context: StoreTenantContext,
    reservationId: string,
  ): Promise<ReservationRecord> {
    const reservation = await this.getReservation(context, reservationId);
    if (!reservation) throw new Error('reservation_not_found');
    if (reservation.status !== 'active') throw new Error('reservation_transition_invalid');
    reservation.status = 'consumed';
    this.reservations.set(reservation.id, reservation);
    return reservation;
  }

  // For expiry job in-memory
  async expireReservations(now = Date.now()): Promise<number> {
    let count = 0;
    for (const [id, r] of this.reservations) {
      if (r.status === 'active' && r.expiresAt <= now) {
        r.status = 'expired';
        const stockKey = this.key(r.tenantId, r.branchId, r.productId);
        const stock = this.stock.get(stockKey);
        if (stock) {
          stock.available += r.quantity;
          this.stock.set(stockKey, stock);
        }
        count++;
        this.reservations.set(id, r);
      }
    }
    return count;
  }
}

export class PersistentInventoryStore implements InventoryStore {
  constructor(private readonly db: DatabaseHandle) {
    if (!db.role) throw new Error('database_role_required');
  }

  static fromConnectionString(
    connectionString: string,
    role = 'platform_app',
  ): PersistentInventoryStore {
    return new PersistentInventoryStore(createDatabase(connectionString, { role }));
  }

  async close(): Promise<void> {
    await this.db.close();
  }

  async upsertProduct(product: ProductRecord): Promise<void> {
    await withTenantTransaction(
      this.db,
      { tenantId: product.tenantId, requestId: `product.upsert:${product.id}` },
      async (tx) => {
        await tx.execute(sql`
          insert into products (id, tenant_id, sku, name, active)
          values (${product.id}::uuid, ${product.tenantId}::uuid, ${product.sku}, ${product.name}, ${product.active})
          on conflict (tenant_id, sku) do update set name = excluded.name, active = excluded.active, updated_at = now()
        `);
      },
    );
  }

  async setStock(record: StockRecord): Promise<void> {
    await withTenantTransaction(
      this.db,
      { tenantId: record.tenantId, requestId: `stock.set:${record.branchId}:${record.productId}` },
      async (tx) => {
        await tx.execute(sql`
          insert into stock_per_branch (tenant_id, branch_id, product_id, available)
          values (${record.tenantId}::uuid, ${record.branchId}::uuid, ${record.productId}::uuid, ${record.available})
          on conflict (tenant_id, branch_id, product_id)
          do update set available = excluded.available, updated_at = now()
        `);
      },
    );
  }

  async getStock(
    context: StoreTenantContext,
    branchId: string,
    productId: string,
  ): Promise<StockRecord | null> {
    return withTenantTransaction(this.db, context, async (tx) => {
      const rows = await tx.execute<StockRecord>(sql`
        select tenant_id as "tenantId", branch_id as "branchId", product_id as "productId", available
        from stock_per_branch
        where tenant_id = ${context.tenantId}::uuid
          and branch_id = ${branchId}::uuid
          and product_id = ${productId}::uuid
        limit 1
      `);
      return (rows[0] as StockRecord) ?? null;
    });
  }

  async listReservations(
    context: StoreTenantContext,
    opts: { limit?: number; cursor?: string } = {},
  ): Promise<{ items: ReservationRecord[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(opts.limit ?? 25, 1), 100);
    const cursor = decodePageCursor(opts.cursor);
    const before = cursor ? sql`and (created_at, id) < ${pageCursorBoundary(cursor)}` : sql``;
    return withTenantTransaction(this.db, context, async (tx) => {
      const rows = await tx.execute<ReservationRecord & { cursor_created_at: string }>(sql`
        select id, tenant_id as "tenantId", branch_id as "branchId",
               product_id as "productId", quantity, status,
               extract(epoch from expires_at)*1000 as "expiresAt",
               extract(epoch from created_at)*1000 as "createdAt",
               created_by as "createdBy", order_id as "orderId",
               created_at::text as cursor_created_at
        from inventory_reservations
        where tenant_id = ${context.tenantId}::uuid
        ${before}
        order by created_at desc, id desc
        limit ${limit + 1}
      `);
      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const items: ReservationRecord[] = page.map((r) => ({
        id: r.id,
        tenantId: r.tenantId,
        branchId: r.branchId,
        productId: r.productId,
        quantity: r.quantity,
        status: r.status,
        expiresAt: r.expiresAt,
        createdAt: r.createdAt,
        createdBy: r.createdBy,
        ...(r.orderId !== undefined ? { orderId: r.orderId } : {}),
        correlationId: r.correlationId,
      }));
      const lastRow = page[page.length - 1];
      const nextCursor =
        hasMore && lastRow
          ? encodePageCursor({ createdAt: lastRow.cursor_created_at, id: lastRow.id })
          : null;
      return { items, nextCursor };
    });
  }

  async listStock(
    context: StoreTenantContext,
    branchId: string,
    options: {
      q?: string | undefined;
      limit?: number | undefined;
      cursor?: string | undefined;
    } = {},
  ): Promise<{ items: StockListItem[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
    const q = options.q?.trim() ?? null;
    let cursorSku: string | null = null;
    if (options.cursor) {
      try {
        cursorSku = Buffer.from(options.cursor, 'base64url').toString('utf8');
      } catch {
        cursorSku = null;
      }
    }
    return withTenantTransaction(this.db, context, async (tx) => {
      // Use ILIKE for simple, GIN-trgm index will accelerate. For FTS we could use to_tsvector, but keep ILIKE for simplicity.
      const rows = await tx.execute<StockListItem>(sql`
        select p.id as "productId", p.sku as sku, p.name as name, s.branch_id as "branchId", s.available as available
        from stock_per_branch s
        join products p on p.id = s.product_id and p.tenant_id = s.tenant_id
        where s.tenant_id = ${context.tenantId}::uuid
          and s.branch_id = ${branchId}::uuid
          and (${q}::text is null or p.sku ilike '%' || ${q} || '%' or p.name ilike '%' || ${q} || '%')
          and (${cursorSku}::text is null or p.sku > ${cursorSku})
        order by p.sku
        limit ${limit + 1}
      `);
      const hasMore = rows.length > limit;
      const items = hasMore ? (rows.slice(0, limit) as StockListItem[]) : (rows as StockListItem[]);
      const nextCursor =
        hasMore && items.length > 0
          ? Buffer.from(items[items.length - 1]!.sku).toString('base64url')
          : null;
      return { items, nextCursor };
    });
  }

  async reserve(context: StoreTenantContext, input: ReserveInput): Promise<ReservationRecord> {
    const expiresAt = new Date(Date.now() + (input.expiresInMs ?? DEFAULT_RESERVATION_TTL_MS));
    const correlationId = input.correlationId;
    return withTenantTransaction(this.db, context, async (tx) => {
      // Atomic decrement with guard
      const updated = await tx.execute<{ available: number }>(sql`
        update stock_per_branch
        set available = available - ${input.quantity}, updated_at = now()
        where tenant_id = ${context.tenantId}::uuid
          and branch_id = ${input.branchId}::uuid
          and product_id = ${input.productId}::uuid
          and available >= ${input.quantity}
        returning available
      `);
      if (updated.length === 0) {
        // Determine if product/stock missing vs out of stock
        const stockRows = await tx.execute<{ available: number }>(sql`
          select available from stock_per_branch
          where tenant_id = ${context.tenantId}::uuid
            and branch_id = ${input.branchId}::uuid
            and product_id = ${input.productId}::uuid
        `);
        if (stockRows.length === 0) throw new Error('stock_not_found');
        throw new Error('out_of_stock');
      }

      const reservationId = randomUUID();
      const rows = await tx.execute<{
        id: string;
        tenant_id: string;
        branch_id: string;
        product_id: string;
        quantity: number;
        status: string;
        expires_at: string;
        created_at: string;
        created_by: string;
      }>(sql`
        insert into inventory_reservations (id, tenant_id, branch_id, product_id, quantity, status, expires_at, created_by)
        values (${reservationId}::uuid, ${context.tenantId}::uuid, ${input.branchId}::uuid, ${input.productId}::uuid, ${input.quantity}, 'active', ${expiresAt.toISOString()}::timestamptz, ${input.createdBy}::uuid)
        returning id, tenant_id, branch_id, product_id, quantity, status, expires_at, created_at, created_by
      `);
      const row = rows[0];
      if (!row) throw new Error('reservation_create_failed');

      await tx.execute(sql`
        insert into inventory_movements (tenant_id, branch_id, product_id, delta, reason, correlation_id, created_by)
        values (${context.tenantId}::uuid, ${input.branchId}::uuid, ${input.productId}::uuid, ${-input.quantity}, 'reserve', ${correlationId}, ${input.createdBy}::uuid)
      `);

      await writeOutboxEvent(tx, {
        tenantId: context.tenantId,
        aggregateType: 'inventory',
        aggregateId: reservationId,
        eventType: 'inventory.reserved',
        payload: {
          reservationId,
          productId: input.productId,
          branchId: input.branchId,
          quantity: input.quantity,
        },
        correlationId,
      });

      return {
        id: row.id,
        tenantId: row.tenant_id,
        branchId: row.branch_id,
        productId: row.product_id,
        quantity: row.quantity,
        status: row.status as ReservationRecord['status'],
        expiresAt: new Date(row.expires_at).getTime(),
        createdAt: new Date(row.created_at).getTime(),
        createdBy: row.created_by,
        correlationId,
      };
    });
  }

  async getReservation(
    context: StoreTenantContext,
    reservationId: string,
  ): Promise<ReservationRecord | null> {
    return withTenantTransaction(this.db, context, async (tx) => {
      const rows = await tx.execute<ReservationRecord>(sql`
        select id, tenant_id as "tenantId", branch_id as "branchId",
               product_id as "productId", quantity, status,
               extract(epoch from expires_at)*1000 as "expiresAt",
               extract(epoch from created_at)*1000 as "createdAt",
               order_id as "orderId", created_by as "createdBy",
               correlation_id
        from inventory_reservations
        where tenant_id = ${context.tenantId}::uuid and id = ${reservationId}::uuid
        limit 1
      `);
      return (rows[0] as unknown as ReservationRecord) ?? null;
    });
  }

  async linkOrder(
    context: StoreTenantContext,
    reservationId: string,
    orderId: string,
  ): Promise<void> {
    await withTenantTransaction(this.db, context, async (tx) => {
      const updated = await tx.execute<{ id: string }>(sql`
        update inventory_reservations
        set order_id = ${orderId}::uuid, updated_at = now()
        where tenant_id = ${context.tenantId}::uuid
          and id = ${reservationId}::uuid
          and status = 'active'
          and expires_at > now()
        returning id
      `);
      if (updated.length === 0) throw new Error('reservation_invalid');
    });
  }

  async releaseReservation(
    context: StoreTenantContext,
    reservationId: string,
  ): Promise<ReservationRecord> {
    return withTenantTransaction(this.db, context, async (tx) => {
      const rows = await tx.execute<{
        id: string;
        branch_id: string;
        product_id: string;
        quantity: number;
        status: string;
      }>(sql`
        select id, branch_id, product_id, quantity, status
        from inventory_reservations
        where tenant_id = ${context.tenantId}::uuid and id = ${reservationId}::uuid
        for update
      `);
      const row = rows[0];
      if (!row) throw new Error('reservation_not_found');
      if (row.status !== 'active') throw new Error('reservation_transition_invalid');
      await tx.execute(sql`
        update inventory_reservations
        set status = 'released', updated_at = now()
        where tenant_id = ${context.tenantId}::uuid and id = ${reservationId}::uuid
      `);
      await tx.execute(sql`
        update stock_per_branch
        set available = available + ${row.quantity}, updated_at = now()
        where tenant_id = ${context.tenantId}::uuid
          and branch_id = ${row.branch_id}::uuid
          and product_id = ${row.product_id}::uuid
      `);
      await tx.execute(sql`
        insert into inventory_movements (tenant_id, branch_id, product_id, delta, reason, correlation_id)
        select ${context.tenantId}::uuid, ${row.branch_id}::uuid, ${row.product_id}::uuid,
               ${row.quantity}, 'release', ${'release:' + reservationId}
        where not exists (
          select 1 from inventory_movements where correlation_id = ${'release:' + reservationId}
        )
      `);
      const updated = await this.getReservationInTx(tx, context, reservationId);
      if (!updated) throw new Error('reservation_not_found');
      return updated;
    });
  }

  async consumeReservation(
    context: StoreTenantContext,
    reservationId: string,
  ): Promise<ReservationRecord> {
    return withTenantTransaction(this.db, context, async (tx) => {
      const rows = await tx.execute<{ id: string; status: string }>(sql`
        select id, status from inventory_reservations
        where tenant_id = ${context.tenantId}::uuid and id = ${reservationId}::uuid
        for update
      `);
      const row = rows[0];
      if (!row) throw new Error('reservation_not_found');
      if (row.status !== 'active') throw new Error('reservation_transition_invalid');
      await tx.execute(sql`
        update inventory_reservations
        set status = 'consumed', updated_at = now()
        where tenant_id = ${context.tenantId}::uuid and id = ${reservationId}::uuid
      `);
      const movementCorrelation = `consume:${reservationId}`;
      await tx.execute(sql`
        insert into inventory_movements (tenant_id, branch_id, product_id, delta, reason, correlation_id)
        select r.tenant_id, r.branch_id, r.product_id, 0, 'consume', ${movementCorrelation}
        from inventory_reservations r
        where r.tenant_id = ${context.tenantId}::uuid and r.id = ${reservationId}::uuid
          and not exists (
            select 1 from inventory_movements where correlation_id = ${movementCorrelation}
          )
      `);
      const updated = await this.getReservationInTx(tx, context, reservationId);
      if (!updated) throw new Error('reservation_not_found');
      return updated;
    });
  }

  private async getReservationInTx(
    tx: DatabaseExecutor,
    context: StoreTenantContext,
    reservationId: string,
  ): Promise<ReservationRecord | null> {
    const rows = await tx.execute<ReservationRecord>(sql`
      select id, tenant_id as "tenantId", branch_id as "branchId",
             product_id as "productId", quantity, status,
             extract(epoch from expires_at)*1000 as "expiresAt",
             extract(epoch from created_at)*1000 as "createdAt",
             order_id as "orderId", created_by as "createdBy",
             correlation_id
      from inventory_reservations
      where tenant_id = ${context.tenantId}::uuid and id = ${reservationId}::uuid
      limit 1
    `);
    return (rows[0] as unknown as ReservationRecord) ?? null;
  }
}
