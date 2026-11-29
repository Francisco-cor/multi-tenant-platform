# Product tour

- Last reviewed: 2026-11-28
- Audience: maintainers, contributors, and reviewers evaluating the platform
- Purpose: show tenant isolation, consistency under failure, and operational evidence, not the number of screens
- Rule: do not claim anything you cannot run in the session

## 1. Prepare (2 min)

```bash
pnpm install
cp .env.example .env
docker compose up -d postgres redis s3
pnpm --filter @platform/db migrate
pnpm --filter @platform/db seed   # empty database only; idempotent
pnpm dev
```

Verify:

```bash
curl -fsS http://localhost:4000/health/live
curl -fsS http://localhost:4000/health/ready | jq '.status'
```

Expected: `live` returns `200`; `ready` returns `ok` when PostgreSQL, Redis, and S3 are available. If the worker is not ready, `worker/health/ready` can be `degraded`, which is a valid signal rather than a tour failure.

`pnpm dev` loads `.env` through `scripts/dev.mjs`. If you start an app directly, export the environment or use `node --env-file=.env`.

## 2. State the status (1 min)

Open the [status section](../README.md#status). Show:

- The core platform flows and their tests.
- The reference modules that are still partial, and why.
- The production gaps that are listed explicitly.

Do not present a phase as complete unless its code, tests, and documentation exist. The current scope is in [IMPLEMENTATION_PLAN_2026-11-28.md](../IMPLEMENTATION_PLAN_2026-11-28.md), and the historical evidence is in [docs/audit/2026-11-13-hardening.md](./audit/2026-11-13-hardening.md).

## 3. Tenant isolation A/B (3 min)

Run the suite that creates mirrored data in two tenants and verifies that A cannot see B:

```bash
pnpm --filter @platform/api test src/fase13.isolation.test.ts
```

Expected: PASS. It includes two tenant contexts, rejects `x-tenant-id`, and exercises tenant-scoped resources. For real PostgreSQL RLS, show the `integration` job in CI or run `RUN_DB_INTEGRATION=1 pnpm --filter @platform/db test:integration` against PostgreSQL.

Do not use `dev-login` against the persistent API in a tour: the persistent identity path is not validated against the seeded database. The in-memory `dev-login` remains valid for unit tests. See [identity and tenant context](./architecture/identity-and-tenant-context.md).

## 4. RBAC (2 min)

```bash
pnpm --filter @platform/api test src/app.test.ts
```

Expected: PASS. It includes an operator without `members:invite` receiving `403` and an auditor without write access. The UI may hide the button, but the API is the authority.

## 5. Inventory stock 1 (2 min)

```bash
pnpm --filter @platform/api test src/inventory.concurrent.test.ts
```

Expected: 50 concurrent requests against stock 1 produce exactly one success (`201`) and 49 conflicts (`409`); the final `available` value is `0`.

## 6. Payment after charge (2 min)

```bash
pnpm --filter @platform/worker test src/payments.saga.test.ts
```

Expected: the first attempt fails after `charge`; the retry uses the same `provider_key` and `chargeCalls` stays at 1. State clearly that this uses `FakePaymentProvider`. The `StripePaymentProvider` has unit tests but has not been tested against the real Stripe API or a sandbox.

## 7. Outbox, DLQ, and traces (2 min)

```bash
pnpm --filter @platform/worker test src/outbox.dedupe.test.ts src/relay/outboxRelay.test.ts
curl -s -H "Authorization: Bearer $METRICS_TOKEN" http://localhost:4000/metrics \
  | grep -E 'outbox|payment_unknown|http_requests_total'
```

Expected: dedupe by `jobId` and `processed_jobs`, backoff, and a dead-letter queue. Show [observability runbook](./runbooks/observability.md) for the correlation path from `x-request-id` and `traceparent` to audit, outbox, and worker. Do not claim that every alert is firing.

The API `/metrics` endpoint checks `METRICS_TOKEN` when it is configured. A request without a valid Bearer token gets `403`; a production-like process without a token returns `503`. Keep the endpoint on a private network or behind an allowlisted proxy. The worker uses `WORKER_METRICS_TOKEN`.

## 8. Webhooks and SSRF (1 min)

```bash
pnpm --filter @platform/worker test src/webhook-egress.test.ts
```

Expected: blocking of `127.0.0.1`, `169.254.169.254`, private ranges, mixed public and private DNS answers, and disallowed ports. State clearly that DNS pinning is implemented and the egress proxy is still pending.

## 9. Close (1 min)

Show `pnpm openapi:check` and `node scripts/check-docs-links.mjs`. Explain that the OpenAPI gate builds the app and compares the real Fastify route table with OpenAPI 3.1; the hash is only a reminder of an intentional change.

## Claims policy

This repository does not make the following claims. Do not make them in a tour, README, release note, or issue.

- "E2E is opt-in" or "E2E is complete in CI": browser E2E runs in CI for same-repository pull requests and `main`. Fork pull requests skip it by design because they do not get repository context. Playwright uses in-memory stores and `dev-login`, not the seeded database or a production-like environment.
- "Stripe works in production": the adapter is implemented and unit tested with mocks, but there is no sandbox or live validation.
- "KMS or Vault manages secrets": the webhook key comes from the environment and rotation is manual.
- "There is an egress proxy or allowlist": only DNS pinning and private-range blocking are implemented.
- "Kubernetes or Terraform is supported": no manifests or modules exist in the tree.
- "Backups are automatic": there is a command and a restore drill, but no deployed cron or point-in-time recovery.
- "API metrics are public" or "the token is enough": `/metrics` requires `METRICS_TOKEN` when configured and must still be network-restricted. The worker uses `WORKER_METRICS_TOKEN`.
- "CI tests a real S3 or MinIO endpoint": local Compose and CI use Adobe S3Mock. Production must use real S3 or MinIO.
- "OpenAPI is executable truth": `openapi:check` compares the real route table, security requirements, and `Idempotency-Key`, and fails on drift. The hash only records an intentional change.
- "Tenant isolation is absolute": RLS is a guardrail against application bugs, not a boundary against a compromised application process.

## Safe statements

- "Isolation has three layers: authenticated context, tenant-scoped repository, and `FORCE ROW LEVEL SECURITY`; the database roles separate tenant traffic, credentials, and the global relay."
- "The payment saga avoids a double charge with a deterministic provider key. The `unknown` state is explicit and reconciled; it is not treated as a failure."
- "CI covers quality, unit, integration, security, Docker, and same-repository E2E. Load scenarios are manual and are not presented as CI evidence."
