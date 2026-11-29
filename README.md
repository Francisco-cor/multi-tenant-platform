# Multi-Tenant SaaS Platform

An open-source reference architecture for multi-tenant SaaS products. It implements the platform layer that most SaaS products rebuild: tenant-aware identity and sessions, organizations and memberships, role-based access control, PostgreSQL row-level security, audit logging, a transactional outbox with workers, S3-backed files, and signed webhooks. Branches, orders, inventory, and payments are included as reference modules that show how a domain plugs into that core.

The code is TypeScript across the stack and runs locally with Docker Compose and pnpm. It is a working reference, not a hosted product and not a production certification. The [status](#status) section lists what is proven and what is not.

## What it is

- A reusable platform core for tenant isolation, identity, authorization, audit, background work, files, and webhooks.
- A set of reference domain modules that demonstrate the core boundaries without pretending to be a complete business application.
- An evidence-first codebase: migrations, unit and integration tests, an OpenAPI conformance check, security checks, and CI for quality, integration, Docker, and browser E2E.

## What it is not

- Not a finished SaaS product. Billing, plan management, a support console, and customer onboarding are not included.
- Not an operations suite for one industry. Branches, orders, inventory, and payments are examples of domain modules, not the product identity.
- Not production-certified. There is no SOC 2 or ISO 27001 report, no uptime commitment, and no managed service.
- Not a Kubernetes or Terraform distribution. Local Compose files and container images exist; cluster manifests do not.
- Not a no-code or plugin runtime. Extension means code plus replaceable adapters.

## Modules

### Core

| Module                  | What it provides                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------------------- |
| Identity and sessions   | OIDC login with state, nonce, and PKCE; one-time state; session cookies; test-only `dev-login`           |
| Tenants and memberships | Organizations, memberships, invitations with web acceptance, tenant subdomains, organization switching   |
| RBAC                    | API permission checks, a role-permission matrix, and owner/admin/member/auditor roles                    |
| PostgreSQL RLS          | Tenant-scoped transactions with `app.tenant_id`, `FORCE ROW LEVEL SECURITY`, and separate database roles |
| Audit                   | Append-only tenant audit log plus a platform audit log for non-tenant events                             |
| Outbox and workers      | Transactional outbox, relay with `SKIP LOCKED`, BullMQ workers, dedupe, leases, and a dead-letter queue  |
| Files                   | S3 presigned upload and download, finalize step, tenant checks, and garbage collection                   |
| Webhooks                | HMAC signatures, inbound dedupe, deliveries, replay, and an SSRF egress guard                            |

Supporting infrastructure includes Redis cache and rate limits, circuit breakers, OpenTelemetry traces, Prometheus metrics, and Grafana dashboards.

### Reference domain modules

| Module    | What it provides                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Branches  | Organization-scoped locations and membership checks                                                                            |
| Orders    | Order creation and retrieval with idempotency and payment saga wiring. Line items and captured prices are not implemented yet. |
| Inventory | Temporary reservations with atomic decrement and expiry, including a stock-1 concurrency test                                  |
| Payments  | Payment state machine, fake provider, Stripe adapter (unit tested only), webhook HMAC, and a reconciler                        |

These modules are optional integration examples. A fork can remove them or use them as a template for its own domain.

## Architecture summary

One Next.js app serves the UI and the server-side BFF. One Fastify API serves `/v1`. One worker process runs BullMQ jobs and the outbox relay. PostgreSQL is the system of record. Redis provides cache, rate limiting, queues, and dedupe. S3 stores files through presigned URLs. An external OIDC provider handles sign-in.

```text
browser
  -> web (Next.js, tenant host, BFF)
  -> api (Fastify, /v1)
       -> PostgreSQL (RLS, migrations, outbox, audit)
       -> Redis (cache, rate limit, BullMQ)
       -> S3 (presigned files)
       -> OIDC provider
  worker (BullMQ + outbox relay)
       -> PostgreSQL, Redis, S3, payment provider, webhook endpoints
```

Tenant isolation has three layers:

1. The authenticated context is the only source of `tenant_id`.
2. Tenant-scoped repositories require an explicit context; there are no global lookups by ID.
3. PostgreSQL enforces `FORCE ROW LEVEL SECURITY` inside transactions that set `app.tenant_id`.

The database roles are separated: `platform_app` for tenant requests, `platform_auth` for credentials and sessions, and `platform_worker` for the global relay. The worker uses explicit global-row policies and `NOINHERIT` instead of `BYPASSRLS`, and never serves tenant requests. See [tenant isolation](docs/architecture/tenant-isolation.md), [system context](docs/architecture/system-context.md), and the [ADRs](docs/adr/).

## Requirements

- Node.js `24.x`
- pnpm `11.x`
- Docker Engine or Docker Desktop with Compose v2
- An OIDC provider if you want a signed-in browser session

## Quickstart

```bash
pnpm install
cp .env.example .env
docker compose up -d
pnpm --filter @platform/db migrate
pnpm --filter @platform/db seed   # optional, idempotent, creates demo data
pnpm dev
```

On PowerShell, replace `cp` with `Copy-Item .env.example .env`.

Compose starts PostgreSQL, Redis, S3Mock, the OpenTelemetry collector, Prometheus, Grafana, and Alertmanager. It does not start the API, web, or worker; `pnpm dev` runs those from the workspace with `tsx watch`.

Deployed environments should start from [`.env.production.example`](.env.production.example), not the local `.env.example`. The [configuration reference](docs/CONFIGURATION.md) lists every variable and the fail-closed production checks.

Local endpoints:

- Web: <http://localhost:3000>, demo tenant: <http://acme.app.localhost:3000>
- API: <http://localhost:4000>
- API liveness: <http://localhost:4000/health/live>
- Worker readiness: <http://localhost:4010/health/ready>
- Grafana: <http://localhost:3001>
- Prometheus: <http://localhost:9090>
- S3Mock: <http://localhost:9000>

The seed creates the `acme` and `contoso` demo organizations, two demo users, branches, and products. Browser sign-in uses OIDC, and the local Compose stack does not include an identity provider: set `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, and `OIDC_REDIRECT_URI` to a provider you control before signing in. The `dev-login` route is for tests and the in-memory identity store; it is not validated against the persistent seeded database. See [identity and tenant context](docs/architecture/identity-and-tenant-context.md).

`pnpm dev` loads `.env` through `scripts/dev.mjs`. Running an app script directly, such as `pnpm --filter @platform/api dev`, does not load `.env`; export the variables or use `node --env-file=.env`.

Local Compose uses Adobe S3Mock as an S3-compatible test double because MinIO's public images now require registry authentication. Production must point `S3_ENDPOINT` at real S3 or MinIO.

## Verification

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test:unit
pnpm openapi:check
node scripts/check-docs-links.mjs
```

`pnpm test:integration` expects PostgreSQL, Redis, and S3-compatible storage. CI runs it with service containers. The browser E2E suite runs with `pnpm test:e2e`; CI runs it for pull requests from this repository and for pushes to `main`. Fork pull requests skip E2E because they do not get repository context, and the CI gate records the skip instead of treating it as a pass.

The full gate list lives in [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

## Repository layout

```text
apps/web         Next.js UI, tenant middleware, and server-side BFF
apps/api         Fastify API, auth, tenant context, and domain routes
apps/worker      Outbox relay, BullMQ jobs, and reconcilers
packages/auth    Identity and authorization contracts
packages/config  Validated environment configuration
packages/contracts HTTP schemas and error envelopes
packages/db      Tenant-scoped data access, migrations, and seed
packages/domain  Domain rules, roles, and state machines
packages/observability Correlation IDs, logging, tracing, and metrics
packages/testing Shared test helpers
docs/            Architecture, ADRs, API contract, runbooks, and audits
infra/           Local observability configuration
scripts/         Dev runner, OpenAPI check, and docs link check
```

## Status

This is a reference architecture in active development, not a supported production release. Expect breaking changes until a tagged release exists.

- The core flows are implemented and covered by unit and integration tests: tenant isolation, RBAC, invitations, audit, outbox, files, webhooks, and observability.
- The web shell, sign-in, invitation acceptance, tenant 404 and all signed-in pages (dashboard, branches, orders, inventory, files, members) render from an English/Spanish message catalog (`DEFAULT_LOCALE`, `SUPPORTED_LOCALES`). Invitation emails link to the organization subdomain, and the `/invitations/<token>` page completes acceptance after sign-in.
- Tenant settings store locale, timezone and branding per organization and are editable at `/settings`. The shell does not apply the stored theme or locale yet; that precedence is tracked in the roadmap.
- The reference domain modules are partial. Orders do not capture line items or server-computed prices; checkout can link an active inventory reservation (`reservationId`) and the worker consumes it on payment, but automatic release on a failed payment currently relies on the 15-minute expiry or the explicit release endpoint. The Stripe adapter has unit tests but has not been tested against the live Stripe API.
- Production gaps are explicit: no KMS or Vault integration, no egress proxy, no Kubernetes or Terraform manifests, no automated backup or point-in-time recovery, and no CDN or antivirus scan for files.
- The API `/metrics` endpoint checks `METRICS_TOKEN`. When the token is configured, a request without a matching Bearer token gets `403`; a production-like process without a token returns `503`. Token auth does not replace network restrictions: keep the endpoint on a private network or behind an allowlisted proxy.
- CI evidence covers quality, unit, integration, security, Docker, and same-repository E2E. It does not cover a live payment provider, a real OIDC tenant, or a production cluster.

The authoritative scope and task list for the current generalisation work is [IMPLEMENTATION_PLAN_2026-11-28.md](IMPLEMENTATION_PLAN_2026-11-28.md). The historical hardening audit is [docs/audit/2026-11-13-hardening.md](docs/audit/2026-11-13-hardening.md). The consolidated audit is [docs/audit/2026-11-28-deep-audit.md](docs/audit/2026-11-28-deep-audit.md).

## Documentation

- [Documentation index](docs/README.md), currently mostly Spanish while English guides are added.
- [Configuration reference](docs/CONFIGURATION.md) and [production environment template](.env.production.example)
- [Extending the platform](docs/EXTENDING.md)
- [Translations and language policy](docs/TRANSLATIONS.md)
- [Citation metadata](CITATION.cff)
- [Product tour and claims policy](docs/tour.md)
- [System context](docs/architecture/system-context.md)
- [Tenant isolation](docs/architecture/tenant-isolation.md)
- [Identity and tenant context](docs/architecture/identity-and-tenant-context.md)
- [Permissions matrix](docs/permissions-matrix.md)
- [API contract](docs/api/README.md)
- [Runbooks](docs/runbooks/)
- [Roadmap](ROADMAP.md) and [changelog](CHANGELOG.md)

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Decisions are described in [GOVERNANCE.md](GOVERNANCE.md), and the current maintainers are listed in [MAINTAINERS.md](MAINTAINERS.md).

## Security and support

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Do not open a public issue for a security report. Usage questions and support routes are in [SUPPORT.md](SUPPORT.md).

## License

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 Francisco Cordero.
