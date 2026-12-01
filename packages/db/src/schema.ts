import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    oidcIssuer: text('oidc_issuer').notNull(),
    oidcSubject: text('oidc_subject').notNull(),
    email: text('email').notNull(),
    displayName: text('display_name').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('users_oidc_identity_idx').on(table.oidcIssuer, table.oidcSubject)],
);

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    status: text('status').notNull().default('active'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('organizations_slug_idx').on(table.slug)],
);

// Sessions are user-scoped, not tenant-scoped: a session can switch tenants
// without a new login, so it has no tenant_id and no tenant RLS policy.
export const sessions = pgTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    selectedTenantId: uuid('selected_tenant_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    absoluteExpiresAt: timestamp('absolute_expires_at', { withTimezone: true }),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    createdIp: text('created_ip'),
  },
  (table) => [
    index('sessions_user_idx').on(table.userId, table.expiresAt),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ],
);

export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('operator'),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('memberships_tenant_user_idx').on(table.tenantId, table.userId),
    index('memberships_tenant_id_idx').on(table.tenantId, table.id),
    index('memberships_user_idx').on(table.userId),
  ],
);

export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    invitedBy: uuid('invited_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('invitations_token_hash_key').on(table.tokenHash),
    index('invitations_tenant_email_idx').on(table.tenantId, table.email),
    index('invitations_tenant_pending_expiry_idx')
      .on(table.tenantId, table.expiresAt)
      .where(sql`accepted_at is null`),
  ],
);

// audit_log keeps tenant_id nullable at the column level because a CHECK
// constraint, not a NOT NULL, enforces it (migration 0024).
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => organizations.id, { onDelete: 'restrict' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    resourceId: uuid('resource_id'),
    requestId: text('request_id').notNull(),
    metadata: jsonb('metadata').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    traceId: text('trace_id'),
    ip: text('ip'),
    result: text('result'),
    actorUserRef: text('actor_user_ref'),
  },
  (table) => [
    index('audit_log_tenant_created_idx').on(table.tenantId, table.createdAt, table.id),
    index('audit_log_tenant_action_created_idx').on(
      table.tenantId,
      table.action,
      table.createdAt,
      table.id,
    ),
    index('audit_log_retention_created_idx').on(table.createdAt),
    index('audit_log_actor_created_idx').on(table.actorUserId, table.createdAt.desc(), table.id),
  ],
);

// Global (tenant_id is null allowed) audit rows moved out of audit_log in
// 0024 so tenant contexts cannot read or forge platform actions.
export const platformAuditLog = pgTable(
  'platform_audit_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id'),
    actorUserId: uuid('actor_user_id'),
    actorUserRef: text('actor_user_ref'),
    action: text('action').notNull(),
    resourceId: uuid('resource_id'),
    requestId: text('request_id').notNull(),
    metadata: jsonb('metadata').notNull().default({}),
    traceId: text('trace_id'),
    ip: text('ip'),
    result: text('result'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('platform_audit_log_created_idx').on(table.createdAt, table.id)],
);

export const branches = pgTable(
  'branches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('branches_tenant_slug_idx').on(table.tenantId, table.slug),
    index('branches_tenant_id_idx').on(table.tenantId, table.id),
  ],
);

export const tenantFeatureFlags = pgTable(
  'tenant_feature_flags',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    flag: text('flag').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    payload: jsonb('payload').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // Primary key is composite (tenant_id, flag) in the migration; this model
  // intentionally declares no index because the PK already covers tenant_id.
  () => [],
);

export const tenantSettings = pgTable('tenant_settings', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  locale: text('locale').notNull().default('en'),
  timezone: text('timezone').notNull().default('UTC'),
  displayName: text('display_name'),
  primaryColor: text('primary_color'),
  logoUrl: text('logo_url'),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const products = pgTable(
  'products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('products_tenant_sku_idx').on(table.tenantId, table.sku)],
);

export const stockPerBranch = pgTable(
  'stock_per_branch',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    available: integer('available').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('stock_per_branch_product_idx').on(table.tenantId, table.productId)],
);

export const inventoryReservations = pgTable(
  'inventory_reservations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
    status: text('status').notNull().default('active'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    orderId: uuid('order_id'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('inventory_reservations_tenant_expires_idx')
      .on(table.tenantId, table.expiresAt)
      .where(sql`status = 'active'`),
    index('inventory_reservations_branch_product_idx').on(
      table.tenantId,
      table.branchId,
      table.productId,
    ),
  ],
);

export const inventoryMovements = pgTable(
  'inventory_movements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    delta: integer('delta').notNull(),
    reason: text('reason').notNull(),
    correlationId: text('correlation_id').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('inventory_movements_tenant_product_created_idx').on(
      table.tenantId,
      table.productId,
      table.createdAt,
    ),
    index('inventory_movements_correlation_idx').on(table.correlationId),
  ],
);

export const files = pgTable(
  'files',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'set null' }),
    key: text('key').notNull(),
    filename: text('filename').notNull(),
    contentType: text('content_type').notNull(),
    sizeExpected: integer('size_expected').notNull(),
    sizeActual: integer('size_actual'),
    status: text('status').notNull().default('pending'),
    checksum: text('checksum'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('files_key_unique').on(table.key),
    index('files_tenant_status_idx').on(table.tenantId, table.status),
    index('files_tenant_owner_idx').on(table.tenantId, table.ownerId),
    index('files_tenant_expires_idx')
      .on(table.tenantId, table.expiresAt)
      .where(sql`status = 'pending'`),
  ],
);

export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').notNull(),
    payloadVersion: integer('payload_version').notNull().default(1),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    lastError: text('last_error'),
    correlationId: text('correlation_id'),
    /** Producer-side idempotency key: `tenant:aggregate:eventType:payloadHash`. */
    dedupeKey: text('dedupe_key'),
    claimToken: text('claim_token'),
    claimUntil: timestamp('claim_until', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
  },
  (table) => [
    index('outbox_tenant_status_next_idx')
      .on(table.tenantId, table.status, table.nextAttemptAt)
      .where(sql`status = 'pending'`),
    index('outbox_aggregate_idx').on(table.tenantId, table.aggregateType, table.aggregateId),
    index('outbox_created_idx').on(table.createdAt),
    uniqueIndex('outbox_dedupe_uidx')
      .on(table.tenantId, table.dedupeKey)
      .where(sql`dedupe_key is not null`),
  ],
);

export const processedJobs = pgTable(
  'processed_jobs',
  {
    jobId: text('job_id').primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    queue: text('queue').notNull(),
    result: jsonb('result'),
    processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    status: text('status').notNull().default('completed'),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    leaseToken: text('lease_token'),
    /** Monotonic takeover counter: every new lease claim increments it. */
    leaseFence: bigint('lease_fence', { mode: 'number' }).notNull().default(0),
  },
  (table) => [index('processed_jobs_tenant_idx').on(table.tenantId, table.queue)],
);

export const dlqJobs = pgTable(
  'dlq_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    jobId: text('job_id').notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    queue: text('queue').notNull(),
    payload: jsonb('payload').notNull(),
    cause: text('cause').notNull(),
    attempts: integer('attempts').notNull().default(0),
    status: text('status').notNull().default('pending'),
    correlationId: text('correlation_id'),
    replayCount: integer('replay_count').notNull().default(0),
    lastReplayedAt: timestamp('last_replayed_at', { withTimezone: true }),
    lastReplayCorrelationId: text('last_replay_correlation_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('dlq_tenant_queue_idx').on(table.tenantId, table.queue, table.status),
    uniqueIndex('dlq_jobs_pending_job_unique')
      .on(table.jobId)
      .where(sql`status = 'pending'`),
  ],
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending_payment'),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull().default('USD'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('orders_tenant_status_idx').on(table.tenantId, table.status),
    index('orders_tenant_created_idx').on(table.tenantId, table.createdAt),
    index('orders_branch_idx').on(table.tenantId, table.branchId),
  ],
);

export const paymentAttempts = pgTable(
  'payment_attempts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    providerKey: text('provider_key').notNull(),
    status: text('status').notNull().default('created'),
    providerRef: text('provider_ref'),
    paymentMethodId: text('payment_method_id'),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull().default('USD'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('payment_provider_key_unique').on(table.providerKey),
    index('payment_tenant_status_updated_idx')
      .on(table.tenantId, table.status, table.updatedAt)
      .where(sql`status in ('pending','unknown')`),
    index('payment_tenant_order_idx').on(table.tenantId, table.orderId),
    index('payment_provider_ref_idx')
      .on(table.tenantId, table.providerRef)
      .where(sql`provider_ref is not null`),
  ],
);

export const orderIdempotency = pgTable(
  'order_idempotency',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    response: jsonb('response'),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    attemptId: uuid('attempt_id').references(() => paymentAttempts.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('order_idempotency_tenant_key_unique').on(table.tenantId, table.key),
    index('order_idempotency_tenant_created_idx').on(table.tenantId, table.createdAt),
  ],
);

export const providerInboundSecrets = pgTable(
  'provider_inbound_secrets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    version: integer('version').notNull(),
    secretCiphertext: text('secret_ciphertext').notNull(),
    status: text('status').notNull().default('active'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('provider_inbound_secret_version_unique').on(
      table.tenantId,
      table.provider,
      table.version,
    ),
    index('provider_inbound_secrets_tenant_provider_idx').on(
      table.tenantId,
      table.provider,
      table.status,
      table.version,
    ),
  ],
);

export const inboundPaymentEvents = pgTable(
  'inbound_payment_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    eventId: text('event_id').notNull(),
    providerRef: text('provider_ref'),
    status: text('status'),
    payload: jsonb('payload').notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('inbound_event_tenant_unique').on(table.tenantId, table.eventId),
    index('inbound_tenant_created_idx').on(table.tenantId, table.createdAt),
  ],
);

export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    secretHash: text('secret_hash').notNull(),
    secretCiphertext: text('secret_ciphertext'),
    secretVersion: integer('secret_version').notNull().default(1),
    previousSecretCiphertext: text('previous_secret_ciphertext'),
    previousSecretVersion: integer('previous_secret_version'),
    previousSecretExpiresAt: timestamp('previous_secret_expires_at', { withTimezone: true }),
    events: jsonb('events').notNull(),
    status: text('status').notNull().default('active'),
    version: integer('version').notNull().default(1),
    failureCount: integer('failure_count').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    lastDeliveryAt: timestamp('last_delivery_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('webhook_url_tenant_unique').on(table.tenantId, table.url),
    index('webhook_tenant_status_idx').on(table.tenantId, table.status),
    index('webhook_tenant_created_idx').on(table.tenantId, table.createdAt),
  ],
);

export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
    deliveryKey: text('delivery_key').notNull(),
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').notNull(),
    secretVersion: integer('secret_version').notNull().default(1),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    claimToken: text('claim_token'),
    claimUntil: timestamp('claim_until', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('webhook_delivery_endpoint_delivery_key_unique').on(
      table.endpointId,
      table.deliveryKey,
    ),
    index('webhook_deliveries_tenant_status_next_idx')
      .on(table.tenantId, table.status, table.nextAttemptAt)
      .where(sql`status in ('pending','retrying')`),
    index('webhook_deliveries_endpoint_idx').on(table.tenantId, table.endpointId, table.createdAt),
    index('webhook_deliveries_event_idx').on(table.tenantId, table.eventId),
  ],
);

export const inboundWebhookEvents = pgTable(
  'inbound_webhook_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    eventId: text('event_id').notNull(),
    source: text('source').notNull().default('external'),
    payload: jsonb('payload').notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('inbound_webhook_tenant_event_unique').on(table.tenantId, table.eventId),
    index('inbound_webhook_tenant_created_idx').on(table.tenantId, table.createdAt),
  ],
);

export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    prefix: text('prefix').notNull(),
    hash: text('hash').notNull(),
    scopes: jsonb('scopes').notNull(),
    name: text('name').notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('api_key_prefix_unique').on(table.prefix),
    index('api_keys_tenant_prefix_idx').on(table.tenantId, table.prefix),
    index('api_keys_tenant_created_idx').on(table.tenantId, table.createdAt),
    index('api_keys_last_used_idx')
      .on(table.tenantId, table.lastUsedAt.desc())
      .where(sql`revoked_at is null`),
  ],
);

export const automations = pgTable(
  'automations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    trigger: text('trigger').notNull(),
    action: jsonb('action').notNull(),
    version: integer('version').notNull().default(1),
    enabled: boolean('enabled').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('automations_tenant_trigger_idx')
      .on(table.tenantId, table.trigger)
      .where(sql`enabled = true`),
    index('automations_tenant_created_idx').on(table.tenantId, table.createdAt),
  ],
);

export const schema = {
  users,
  organizations,
  sessions,
  invitations,
  auditLog,
  platformAuditLog,
  memberships,
  branches,
  products,
  stockPerBranch,
  inventoryReservations,
  inventoryMovements,
  files,
  outboxEvents,
  processedJobs,
  dlqJobs,
  orders,
  orderIdempotency,
  paymentAttempts,
  providerInboundSecrets,
  inboundPaymentEvents,
  webhookEndpoints,
  webhookDeliveries,
  inboundWebhookEvents,
  apiKeys,
  automations,
  tenantFeatureFlags,
  tenantSettings,
};

export type Organization = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;
export type OrderIdempotencyRecord = typeof orderIdempotency.$inferSelect;
export type NewOrderIdempotencyRecord = typeof orderIdempotency.$inferInsert;
