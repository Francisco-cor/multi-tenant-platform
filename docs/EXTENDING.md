# Extending the platform

This is a codebase you fork and change, not a plugin runtime. Extension means adding a module or replacing an adapter behind an existing interface, then proving the result with the same tests and gates as the core.

The platform has two kinds of code:

- **Core** provides tenant isolation, identity and sessions, organizations and memberships, RBAC, audit, outbox and workers, files, webhooks, and the observability and cache plumbing.
- **Reference modules** are branches, orders, inventory, and payments. They show how a domain plugs into the core. They are optional and intentionally partial; a fork can delete them or copy their shape.

The boundary is not a folder name. A domain module may use core services, but it must not become the only way to authenticate, resolve a tenant, or enforce RLS.

## Ports and adapters

The useful extension seams are the interfaces below. "Selected by" describes how the current code chooses an implementation. Some seams are environment-selected; others are internal wiring with one production implementation.

| Capability     | Port                                                                                                                                                                              | Shipped implementations                                       | Selected by                                       | Notes                                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Payments       | `PaymentProvider` in [`apps/worker/src/providers/paymentProvider.ts`](../apps/worker/src/providers/paymentProvider.ts)                                                            | `FakePaymentProvider`, `StripePaymentProvider`                | `PAYMENT_PROVIDER`                                | Global per worker process, not per tenant. Stripe has unit tests but has not been exercised against the live Stripe API.           |
| Files          | `FileStore` in [`apps/api/src/file-store.ts`](../apps/api/src/file-store.ts) and `S3Service` in [`apps/api/src/s3.ts`](../apps/api/src/s3.ts)                                     | PostgreSQL metadata store; real S3 client; `FakeS3Service`    | Database-backed metadata; `S3_PROVIDER` for bytes | Metadata, authorization, and audit stay in PostgreSQL. The object store holds bytes only and is never the authorization boundary.  |
| Email          | `EmailAdapter` in [`packages/notifications/src/index.ts`](../packages/notifications/src/index.ts)                                                                                 | `NoopEmailAdapter`, `ConsoleEmailAdapter`, `HttpEmailAdapter` | `EMAIL_PROVIDER`                                  | The HTTP adapter is the vendor seam: a mail bridge owns real provider credentials.                                                 |
| Cache          | `Cache` in [`apps/api/src/cache.ts`](../apps/api/src/cache.ts)                                                                                                                    | In-memory and Redis-backed implementations                    | Runtime wiring; `REDIS_URL`                       | Cache is reconstructible. Losing Redis must not turn into lost writes.                                                             |
| Rate limiting  | `RateLimitStore` and `RateLimiter` in [`apps/api/src/rate-limit.ts`](../apps/api/src/rate-limit.ts)                                                                               | In-memory store; `RedisRateLimitStore`                        | Runtime wiring; `RATE_LIMIT_ENABLED`              | Redis provides atomic counters across replicas. The in-memory store is for local/test use.                                         |
| OIDC state     | `OidcStateStore` in [`packages/auth/src/index.ts`](../packages/auth/src/index.ts)                                                                                                 | In-memory/test store; `RedisOidcStateStore`                   | Runtime wiring                                    | State is one-time and must be shared by replicas. The identity provider itself is configured by `OIDC_*`, not selected by a class. |
| Queues         | `QueueAdapter` and `QueueFactory` in [`apps/worker/src/queues.ts`](../apps/worker/src/queues.ts); `QueuePublisher` in [`packages/db/src/outbox.ts`](../packages/db/src/outbox.ts) | BullMQ queue adapter; outbox publisher                        | Internal wiring                                   | BullMQ is the only production queue implementation. There is no `QUEUE_PROVIDER` switch.                                           |
| Webhook egress | Not a swappable port                                                                                                                                                              | HMAC signing, retries, DNS pinning, private-range blocking    | Application code                                  | There is no egress proxy or allowlist yet; see the SSRF runbook before widening destinations.                                      |
| Identity store | Application store boundary                                                                                                                                                        | In-memory test store; persistent store                        | Application wiring                                | Tests exercise both. Production uses the persistent store; `dev-login` is not a production identity path.                          |

Adapters are constructed at process startup. Changing an adapter does not change the HTTP contract, the tenant context, or the database schema expected by the core.

## Add a module

The sequence below follows the dependency direction: rules first, transport last. It assumes a new tenant-scoped domain capability, which is the common case.

### 1. Domain rules

Put pure rules and state machines in [`packages/domain/src`](../packages/domain/src). Keep them independent of Fastify, Drizzle, Redis, and HTTP. Define allowed states, transitions, invariants, and permission names. Add unit tests next to the code.

If the module introduces a new permission, update the role-permission matrix and [`docs/permissions-matrix.md`](permissions-matrix.md). If it changes a cross-cutting decision, add an ADR under [`docs/adr`](adr/).

### 2. Contracts

Define request and response schemas in [`packages/contracts/src`](../packages/contracts/src), reusing the error envelope and validation conventions. Keep transport validation separate from domain rules: contracts reject malformed input; domain code enforces business invariants.

Update [`docs/api/openapi.yaml`](api/openapi.yaml) in the same change. `pnpm openapi:check` compares the specification with the actual Fastify route table and fails on route, method, security, or idempotency drift.

### 3. API route plugin

Register the route as a Fastify plugin under [`apps/api/src/plugins`](../apps/api/src/plugins), following the existing tenant-scoped routes. A route should:

- Resolve tenant and membership from the authenticated context, never from a body or query parameter.
- Check the permission through the RBAC policy before calling the repository.
- Validate input with the contract schema and return the shared error envelope.
- Use `Idempotency-Key` where retries can duplicate a write, following the existing order/payment patterns.
- Emit audit events and the existing request/correlation logging rather than ad-hoc logs.

Add tests for authorization, tenant isolation, validation, and the happy path. The contract test and OpenAPI check are part of the gate.

### 4. Persistence, migration, and RLS

Add the table and repository in [`packages/db/src`](../packages/db/src). Use the tenant-scoped repository helpers in [`packages/db/src/tenant-repository.ts`](../packages/db/src/tenant-repository.ts) and the context in [`packages/db/src/tenant-context.ts`](../packages/db/src/tenant-context.ts); do not add a global lookup by ID.

Write the migration with the existing expand-contract conventions and run it through [`packages/db/src/migrate.ts`](../packages/db/src/migrate.ts). A tenant-scoped table needs:

- A tenant identifier that the RLS policy uses, plus indexes that include it.
- `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
- The `app.tenant_id` setting applied by the transaction wrapper.
- Grants for `platform_app` and the worker role that are no broader than necessary.
- A downgrade or forward-fix plan; see the migration runbook.

Add an isolation test that attempts a cross-tenant read and write and expects denial. RLS tests are not optional for new tenant tables. Add schema invariants where the database can enforce them.

### 5. Asynchronous work

If the module has side effects that must survive a request, write to the outbox in the same transaction as the state change. Add a handler in the worker and register it with the existing queue wiring. Jobs must carry tenant ID and correlation ID, and handlers must reconstruct a tenant context rather than assume ambient state.

Define retry, dedupe, lease, and dead-letter behavior using the existing outbox and queue conventions. A handler must be idempotent under at-least-once delivery.

### 6. Tests

At minimum:

- Unit tests for domain rules and state transitions.
- Contract tests for schema validation and error envelopes.
- Integration tests for persistence, RLS isolation, and the API route.
- Worker tests for idempotency, retries, and dead-letter behavior when the module is asynchronous.
- The OpenAPI conformance check and the docs link check.

Use the helpers in [`packages/testing/src`](../packages/testing/src) for containers and fixtures. Tests that need PostgreSQL, Redis, or S3 belong in the integration suite, not in unit tests.

### 7. Documentation and configuration

Document the module's purpose, states, permissions, and operational failure modes. Update the docs index, the API contract, and the permissions matrix. If the module adds an environment variable, add it to [`.env.example`](../.env.example), [`docs/CONFIGURATION.md`](CONFIGURATION.md), and [`.env.production.example`](../.env.production.example) with a production requirement.

Update [`README.md`](../README.md) only if the module changes the generalist story. Reference modules should not become the product identity.

## Provider contract tests

When you add or replace an adapter, test it against the port rather than against the caller. A shared contract suite should accept the interface and run against every implementation.

Cover at least:

- **Happy path and mapping.** Verify the adapter maps vendor results into the platform's domain types, including `paid`, `failed`, and `unknown` for payments.
- **Idempotency.** Repeating the same operation must not create a second effect. For payments, reuse the same idempotency key and assert one charge.
- **Failure modes.** Timeouts, connection errors, non-2xx responses, malformed payloads, and rate limits must surface as the port's defined errors, not as vendor-specific exceptions.
- **Signature and replay.** Verify webhook signatures with known test vectors and reject replayed or stale payloads where the contract requires it.
- **Data minimization.** Assert that tokens, secrets, and full message bodies are not logged.
- **Cleanup.** Exercise `close()` or the adapter's shutdown path so tests do not leak connections.

Run the fake adapter in the default test suite. Run a real provider behind an explicit environment gate, with sandbox credentials and a documented cleanup step, and never in default CI. Recorded fixtures are acceptable for request/response shape; they do not replace one manual sandbox run when a provider changes its API.

For storage, include presign expiry, tenant-prefix enforcement, missing-object behavior, and content-type/size rejection. For email, assert the HTTP payload and timeout. For Redis-backed stores, test atomicity and behavior when Redis is unavailable. For OIDC, test state consumption, nonce and PKCE validation, discovery/JWKS caching, and key rotation.

## What is intentionally not pluggable

These are design limits, not missing abstractions to invent in a drive-by change:

- **The runtime is not a plugin loader.** There is no dynamic module discovery, no per-tenant adapter selection, and no no-code extension surface.
- **One payment provider per process.** `PAYMENT_PROVIDER` is global. Multi-provider routing or per-tenant merchant accounts would need a new routing layer.
- **PostgreSQL is the system of record.** The tenant model, RLS, outbox, and audit schema assume it. There is no alternate database adapter.
- **BullMQ is the production queue.** `QueueAdapter` exists for testing and future work, but no alternate production queue is wired or supported.
- **The HTTP API and Next.js BFF are application code.** There is no GraphQL or generic transport plugin layer.
- **KMS/Vault and key rotation automation are absent.** `WEBHOOK_SECRET_ENCRYPTION_KEY` comes from the environment. A real deployment supplies it from a secret manager and owns re-encryption on rotation.
- **There is no egress proxy or host allowlist.** Webhook egress uses DNS pinning and private-range blocking. A network-level egress control is an infrastructure task.
- **Email has no direct SMTP or vendor SDK adapter.** The supported production path is the HTTP bridge; add another adapter only with contract tests.
- **Observability is OTLP-based.** There is no alternate metrics or tracing backend abstraction.
- **There are no Kubernetes or Terraform manifests.** Packaging is local Compose and container images.

If a fork needs one of these, treat it as a design change: write an ADR, add the port and contract tests, document the operational cost, and update the production checklist.
