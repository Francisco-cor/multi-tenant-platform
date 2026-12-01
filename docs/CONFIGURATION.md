# Configuration reference

This page documents the environment variables that the API, worker, and web app read. It describes purpose, defaults, and what changes in a production-like deployment. Local defaults live in [`.env.example`](../.env.example); the production-shaped template is [`.env.production.example`](../.env.production.example).

The API validates configuration with `loadEnvironment` and the worker with `loadWorkerEnvironment`, both in [`packages/config/src/index.ts`](../packages/config/src/index.ts). The web app reads a smaller set directly in [`apps/web/lib/config.ts`](../apps/web/lib/config.ts) and does not run the API schema, so a missing web-only variable is a runtime failure, not a boot failure. The web app resolves its posture with the same rule through [`apps/web/lib/posture.ts`](../apps/web/lib/posture.ts): an explicit `SECURITY_PROFILE` wins, only `NODE_ENV=development`/`test` resolve to the local profile, and anything unset or unknown is treated as deployed. The resolved posture drives Secure and host-only session cookies, dev login, CSP strictness, HSTS and the tenant-proof secret. The API and worker must be started with their full environment; a failure to parse is intentional and means the process should not start.

## Security profile and fail-closed behavior

`NODE_ENV` is not just a logging label. It determines whether production guards run.

| Variable           | Purpose                                                            | Default                 | Production requirement                                                                                                               |
| ------------------ | ------------------------------------------------------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `NODE_ENV`         | Deployment mode: `development`, `test`, `staging`, `production`.   | `development`           | Set to `production` or `staging`. Both are production-like and enforce the same security checks.                                     |
| `SECURITY_PROFILE` | Explicit security posture: `development`, `staging`, `production`. | Derived from `NODE_ENV` | Set to `production`. Do not set `development` in a deployed environment: an explicit value overrides `NODE_ENV` and disables guards. |

`SECURITY_PROFILE` is derived when omitted:

- `NODE_ENV=development` or `NODE_ENV=test` resolves to `development`.
- `NODE_ENV=staging` resolves to `staging`.
- An unset `NODE_ENV` resolves to `production`.
- An unrecognized `NODE_ENV` is not a local profile. Security helpers treat it as deployed, and the API/worker schema rejects it because `NODE_ENV` is an enum.

In other words, a missing or unknown `NODE_ENV` fails closed instead of silently disabling secure cookies, CSRF, HSTS, and the persistent OIDC state guard. The web tier follows the same rule: a deployed profile without `INTERNAL_TENANT_SECRET` refuses to sign the tenant headers rather than falling back to the development literal, and the BFF answers `503 TENANT_PROOF_UNCONFIGURED`.

When the resolved profile is `staging` or `production`, validation enforces all of the following:

- `DATABASE_URL`, `REDIS_URL`, `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `WEBHOOK_SECRET_ENCRYPTION_KEY`, `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_REDIRECT_URI`, `WEBHOOK_INBOUND_SECRET`, and `METRICS_TOKEN` are present and non-empty.
- `S3_PROVIDER` is `s3`, never `fake`.
- `ALLOW_DEV_LOGIN` and `ALLOW_IN_MEMORY` are not `1`.
- `WEB_PUBLIC_URL` and `API_PUBLIC_URL` are not localhost or loopback URLs.
- Every `WEB_ALLOWED_ORIGINS` entry is HTTPS and non-localhost. When the list is empty, `WEB_PUBLIC_URL` is checked as the fallback origin.
- Webhook secrets are not known placeholders and do not contain `change-me`.
- `TRUST_PROXY=1` is accompanied by `TRUST_PROXY_HOPS` or `TRUST_PROXY_CIDRS`.
- A Stripe deployment has `PAYMENT_PROVIDER_WEBHOOK_SECRET`; a non-Stripe deployment has `PAYMENT_WEBHOOK_SECRET`.
- `SESSION_COOKIE_DOMAIN`, when set, equals `TENANT_BASE_DOMAIN` or is a subdomain of it.

The worker has additional production checks: it requires `PAYMENT_PROVIDER_API_KEY`, rejects `PAYMENT_PROVIDER=fake`, and requires an HTTPS `PAYMENT_PROVIDER_BASE_URL` for Stripe.

## API and web

| Variable                 | Purpose                                                                                       | Default                                        | Production requirement                                                                                                      |
| ------------------------ | --------------------------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `APP_NAME`               | Product name in the UI and transactional email copy.                                          | `Platform`                                     | Set it.                                                                                                                     |
| `SUPPORT_EMAIL`          | Support contact rendered in error and empty states.                                           | Empty                                          | Optional; set it for customer-facing deployments.                                                                           |
| `API_HOST`               | API bind address.                                                                             | `0.0.0.0`                                      | Set by the platform or container runtime.                                                                                   |
| `API_PORT`               | API listen port.                                                                              | `4000`                                         | Must match the service and proxy target.                                                                                    |
| `API_PUBLIC_URL`         | Public API URL used to build absolute links.                                                  | `http://api.localhost:4000`                    | Required in practice: production rejects localhost. Use HTTPS.                                                              |
| `WEB_PUBLIC_URL`         | Public web URL used for links and origin checks.                                              | `http://app.localhost:3000`                    | Required in practice: production rejects localhost. Use HTTPS.                                                              |
| `WEB_PORT`               | Next.js listen port, read outside the config package.                                         | `3000`                                         | Set by the web runtime.                                                                                                     |
| `WEB_ALLOWED_ORIGINS`    | Comma-separated exact browser origins allowed by CORS. No wildcards.                          | Empty                                          | Set every HTTPS origin. When empty, production validates `WEB_PUBLIC_URL` as the fallback origin.                           |
| `API_INTERNAL_URL`       | Server-side BFF base URL for API calls, read by the web app.                                  | `API_PUBLIC_URL`, then `http://127.0.0.1:4000` | Set the internal service URL when web and API are on different networks.                                                    |
| `INTERNAL_TENANT_SECRET` | Signs tenant headers from web middleware to the BFF. Read by the web app, not the API schema. | Local development fallback                     | Required. No boot check: a deployed profile without it refuses to sign and the BFF answers `503 TENANT_PROOF_UNCONFIGURED`. |
| `ALLOW_DEV_LOGIN`        | Enables test-only `dev-login` routes.                                                         | `0`                                            | Must be `0`. A value of `1` fails API startup in a production-like profile.                                                 |
| `ALLOW_IN_MEMORY`        | Allows in-memory adapters instead of Redis/durable stores.                                    | Unset                                          | Must not be `1` in a production-like profile.                                                                               |
| `CSRF_STRICT`            | Enables strict CSRF checks.                                                                   | `0`                                            | Recommended: `1`. Not a boot-time production check, so an omitted value will not stop deployment.                           |
| `RATE_LIMIT_ENABLED`     | Enables request rate limiting.                                                                | `1`                                            | Keep `1` unless a trusted upstream enforces equivalent limits.                                                              |
| `TRUST_PROXY`            | Trusts forwarding headers from a proxy.                                                       | `0`                                            | Set `1` only behind a known proxy.                                                                                          |
| `TRUST_PROXY_HOPS`       | Number of trusted proxy hops, from 1 to 10.                                                   | Unset                                          | Required when `TRUST_PROXY=1` unless `TRUST_PROXY_CIDRS` is set. Prefer exact hops over a blanket trust.                    |
| `TRUST_PROXY_CIDRS`      | Comma-separated proxy CIDRs.                                                                  | Empty                                          | Alternative to `TRUST_PROXY_HOPS`; use the narrowest proxy ranges.                                                          |
| `TENANT_ALLOWLIST`       | Optional comma-separated tenant slugs for edge validation, read by the web app.               | Unset                                          | Optional. This is a routing aid, not an authorization boundary.                                                             |
| `DEFAULT_LOCALE`         | Default UI locale when the cookie and the browser preference do not match.                    | `en`                                           | Set it; it must be present in `SUPPORTED_LOCALES`.                                                                          |
| `SUPPORTED_LOCALES`      | Comma-separated UI locales compiled into the web app. Unknown values are ignored.             | `en,es`                                        | Keep `en`; add locales only when their catalog is compiled and tested.                                                      |

`WEB_ALLOWED_ORIGINS` accepts exact origins such as `https://app.example.com`, not paths or wildcard subdomains. The API's CORS configuration and the tenant/CSRF model assume the web origin and API origin are stable.

### UI locales

The web shell ships with English (`en`, canonical) and Spanish (`es`) catalogs in [`apps/web/lib/i18n.ts`](../apps/web/lib/i18n.ts). The locale resolves in this order:

1. The `platform_locale` HttpOnly cookie, set by the language switch in the shell.
2. The browser's `Accept-Language` header, including region variants such as `es-MX`.
3. `DEFAULT_LOCALE`.

`SUPPORTED_LOCALES` narrows the compiled set; an unknown or empty value falls back to every compiled locale rather than leaving the interface without messages. The root layout writes the resolved locale to `<html lang>`, and the signed-in shell, sign-in page, invitation page, tenant 404 and every signed-in page render from the catalog. Number and date formatting follows the same locale.

### Per-tenant settings

Locale, timezone and branding are data, not environment variables. Each organization has one optional row in `tenant_settings`; when it is missing the API returns the platform defaults (`en`, `UTC`, no branding). Owner and admin edit them at `/settings` or through `PATCH /v1/settings`; every other role with `organization:read` can read them.

The `locale` value is validated as `xx`/`xx-YY` and the UI currently offers `en` and `es`. The stored locale and branding are not applied to the shell yet: the interface still resolves its language from `platform_locale`, `Accept-Language` and `DEFAULT_LOCALE`. Applying tenant values is tracked in the roadmap.

### Invitation links

`POST /v1/members/invitations` emails a link built from `WEB_PUBLIC_URL` plus the organization subdomain, for example `https://acme.app.example.com/invitations/<token>`. `WEB_PUBLIC_URL` must be the base web origin, not a tenant host, so one deployment can serve every tenant. A tenant already encoded in `WEB_PUBLIC_URL` is kept as-is for single-tenant deployments.

The invitation page at `/invitations/<token>` is public: it explains the sign-in requirement and keeps the token as the post-login return path. Sign-in through the dev route or OIDC returns to that path, and `POST /v1/members/invitations/:token/accept` re-checks the session email, the tenant host and the single-use token before creating the membership.

## Database and roles

PostgreSQL is the system of record and the final tenant-isolation boundary. Role separation matters as much as the connection string.

| Variable               | Purpose                                                               | Default           | Production requirement                                                                                                                                   |
| ---------------------- | --------------------------------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`         | PostgreSQL connection string for migrations and runtime.              | Unset             | Required by API and worker. Use TLS and a least-privilege role.                                                                                          |
| `DATABASE_ROLE`        | Tenant-scoped request role used by the API.                           | Unset             | Set to `platform_app`. The schema validates the identifier shape but does not infer the role.                                                            |
| `WORKER_DATABASE_ROLE` | Role used by the relay, the DLQ and the maintenance tenant discovery. | `platform_worker` | Set explicitly and keep separate from `platform_app`. It has no `BYPASSRLS`; tenant-table maintenance runs as `platform_app` inside tenant transactions. |
| `POSTGRES_DB`          | Local Compose database name.                                          | `platform`        | Local Compose only; not read by the application config.                                                                                                  |
| `POSTGRES_USER`        | Local Compose database user.                                          | `platform`        | Local Compose only.                                                                                                                                      |
| `POSTGRES_PASSWORD`    | Local Compose database password.                                      | `platform`        | Local Compose only. Never reuse it in a deployed database.                                                                                               |

The API connection uses `platform_app`; authentication paths use the separate `platform_auth` role described in [tenant isolation](architecture/tenant-isolation.md). The worker relay uses `platform_worker` without `BYPASSRLS` (migration `0025`): it has explicit global-row policies for outbox, DLQ, webhook deliveries and job leases, and tenant-scoped maintenance runs as `platform_app` inside a tenant transaction.

## Redis

Redis backs cache, rate limiting, BullMQ queues, dedupe, and the persistent OIDC state store. It is not a source of truth; where a fallback is safe, the API degrades rather than inventing data.

| Variable         | Purpose                                                         | Default    | Production requirement                                                                            |
| ---------------- | --------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------- |
| `REDIS_URL`      | Redis connection URL for cache, limits, queues, and OIDC state. | Unset      | Required by API and worker. Use `rediss://` or a private network with TLS.                        |
| `REDIS_PASSWORD` | Password used by the local Compose service.                     | `platform` | Local Compose only. Prefer credentials embedded in `REDIS_URL` or a secret manager in deployment. |

Do not point staging and production at the same Redis database. Rate-limit keys, queue names, and OIDC state are namespaced by application concerns, not by environment.

## S3 and object storage

S3 stores file bytes under tenant prefixes. Authorization and metadata stay in PostgreSQL and the API; object storage is never the authorization source.

| Variable        | Purpose                                                              | Default          | Production requirement                                                                                           |
| --------------- | -------------------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------- |
| `S3_PROVIDER`   | Storage adapter: `fake` for local tests or `s3` for a real endpoint. | `fake`           | Must be `s3`. A production-like API or worker refuses to start with `fake`.                                      |
| `S3_ENDPOINT`   | S3-compatible endpoint.                                              | Unset            | Required. Use HTTPS.                                                                                             |
| `S3_REGION`     | Signing region.                                                      | `us-east-1`      | Set the bucket region.                                                                                           |
| `S3_BUCKET`     | Bucket for tenant files.                                             | `platform-local` | Set a dedicated bucket; at least three characters.                                                               |
| `S3_ACCESS_KEY` | Access key for presigning and object operations.                     | Unset            | Required. Use a scoped machine identity, not a human key. An IAM role alone does not satisfy the current schema. |
| `S3_SECRET_KEY` | Secret key paired with `S3_ACCESS_KEY`.                              | Unset            | Required. Store it in a secret manager.                                                                          |

Presigned URL lifetime, upload size, and content-type allowlists are application constants rather than environment variables. The local stack uses S3Mock; production must use real S3 or a compatible service with the same presign semantics.

## OIDC

Sign-in uses an external OIDC provider with discovery, state, nonce, and PKCE. The platform has one issuer per deployment; it is not a per-tenant identity broker.

| Variable                      | Purpose                                                                   | Default  | Production requirement                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------- |
| `OIDC_ISSUER_URL`             | Issuer used for discovery and token validation.                           | Unset    | Required. Use the exact issuer URL expected by the provider.                                                          |
| `OIDC_CLIENT_ID`              | Client identifier.                                                        | Unset    | Required.                                                                                                             |
| `OIDC_CLIENT_SECRET`          | Client secret for confidential clients.                                   | Unset    | Not enforced by the environment schema, but functionally required by most confidential clients. Use a secret manager. |
| `OIDC_REDIRECT_URI`           | Callback URL registered with the provider.                                | Unset    | Required. Use HTTPS and the public API callback, for example `https://api.example.com/v1/auth/callback`.              |
| `OIDC_AUTHORIZATION_ENDPOINT` | Optional authorization endpoint override when discovery cannot supply it. | Unset    | Optional; use only for providers with non-standard discovery.                                                         |
| `OIDC_EMAIL_VERIFIED`         | Policy for the `email_verified` claim: `ignore` or `require`.             | `ignore` | Set `require`. This is not a boot-time production check, so an omitted value keeps the weaker default.                |

The Redis-backed OIDC state store is selected by the application wiring. Replicas must share it; an in-memory state store is not valid for a multi-replica deployment.

## Payments and webhooks

Payment provider selection is global per process. The API verifies inbound webhooks and records attempts; the worker executes provider calls and reconciliation.

| Variable                          | Purpose                                                                              | Default                  | Production requirement                                                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `PAYMENT_PROVIDER`                | Provider adapter: `fake` or `stripe`.                                                | `fake`                   | Set `stripe` (or another real adapter you add). The worker refuses `fake` in a production-like profile.                                    |
| `PAYMENT_PROVIDER_API_KEY`        | Provider API key, read by the worker.                                                | Unset                    | Required by the worker in production. Use a restricted key.                                                                                |
| `PAYMENT_PROVIDER_BASE_URL`       | Provider API base URL.                                                               | `https://api.stripe.com` | Must use HTTPS for Stripe in production.                                                                                                   |
| `PAYMENT_PROVIDER_TIMEOUT_MS`     | Provider HTTP timeout, from 1000 to 30000 ms.                                        | `5000`                   | Set explicitly; keep it below the job timeout.                                                                                             |
| `PAYMENT_PROVIDER_WEBHOOK_SECRET` | Provider webhook signing secret, used to verify Stripe-style signatures.             | Unset                    | Required when `PAYMENT_PROVIDER=stripe`; placeholders are rejected.                                                                        |
| `PAYMENT_WEBHOOK_SECRET`          | Platform HMAC secret for non-provider payment webhooks.                              | Unset                    | Required when `PAYMENT_PROVIDER` is not `stripe`; placeholders are rejected.                                                               |
| `WEBHOOK_INBOUND_SECRET`          | Shared secret for inbound webhook signatures.                                        | Unset                    | Required; placeholders are rejected. Rotate with [the key rotation runbook](runbooks/key-rotation.md).                                     |
| `WEBHOOK_SECRET_ENCRYPTION_KEY`   | 32-byte base64url key that encrypts stored webhook signing secrets with AES-256-GCM. | Unset                    | Required by API and worker. Generate a dedicated key and keep it in KMS/Vault-backed secret storage. There is no built-in KMS integration. |

`PAYMENT_WEBHOOK_SECRET` and `PAYMENT_PROVIDER_WEBHOOK_SECRET` are different secrets: the first authenticates platform-style payment webhooks, the second verifies provider signatures. Do not reuse either for `WEBHOOK_INBOUND_SECRET`.

The webhook encryption key is versioned ciphertext (`v1`), but the configuration has no key-id or multi-key rotation path yet. Rotating it requires re-encrypting stored secrets; see the key rotation runbook before changing it.

## Email

Email delivery is behind a small adapter in [`packages/notifications/src/index.ts`](../packages/notifications/src/index.ts). The platform does not talk to SMTP or a vendor SDK directly.

| Variable              | Purpose                                                                                          | Default | Production requirement                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------- |
| `EMAIL_PROVIDER`      | Delivery mode: `noop` (drop), `console` (log recipient and subject only), or `http` (POST JSON). | `noop`  | Set `http` or add an adapter. `noop` and `console` are not production delivery. This is not a boot-time production check. |
| `EMAIL_FROM`          | Sender address passed to the HTTP bridge and used in templates.                                  | Unset   | Set a verified sender.                                                                                                    |
| `EMAIL_HTTP_ENDPOINT` | HTTP endpoint that owns real provider credentials.                                               | Unset   | Required when `EMAIL_PROVIDER=http`; the adapter throws `email_http_endpoint_required` at construction if it is missing.  |
| `EMAIL_HTTP_TOKEN`    | Bearer token for the HTTP bridge.                                                                | Unset   | Optional, but use it for any non-local endpoint. Store it in a secret manager.                                            |

The HTTP adapter sends `{ from, to, subject, text, html }` with a 10-second timeout and throws `email_http_delivery_failed:network` or `email_http_delivery_failed:<status>` on failure. It does not log the message body, because invitation emails contain tokens.

## Metrics, OpenTelemetry, and logging

| Variable                      | Purpose                                                                      | Default                                              | Production requirement                                                                                                                                                                                                                                                                                          |
| ----------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `METRICS_TOKEN`               | Bearer token required by the API `/metrics` endpoint. Minimum 16 characters. | Unset                                                | Required by the API. A production-like process without it fails startup; requests with a missing or wrong token get `403`.                                                                                                                                                                                      |
| `WORKER_METRICS_TOKEN`        | Bearer token for worker metrics, read outside the worker environment schema. | Unset                                                | Required when `WORKER_HEALTH_HOST` is not loopback; a production-like worker refuses to boot with an unauthenticated public `/metrics`. Set it to the same value as `METRICS_TOKEN` so one Prometheus token file can scrape both endpoints. Both endpoints accept `Authorization: Bearer` or `x-metrics-token`. |
| `OTEL_SERVICE_NAME`           | Service name for traces and metrics.                                         | `platform-api`; worker defaults to `platform-worker` | Set per process.                                                                                                                                                                                                                                                                                                |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | OTLP HTTP endpoint for traces and metrics.                                   | Unset                                                | Set it in deployment. Use TLS or a private collector network.                                                                                                                                                                                                                                                   |
| `LOG_LEVEL`                   | Log verbosity: `fatal`, `error`, `warn`, `info`, `debug`, `trace`.           | `info`                                               | Use `info` or stricter. Never enable request-body logging in production.                                                                                                                                                                                                                                        |
| `GRAFANA_ADMIN_USER`          | Local Grafana administrator name.                                            | `admin`                                              | Local Compose only.                                                                                                                                                                                                                                                                                             |
| `GRAFANA_ADMIN_PASSWORD`      | Local Grafana administrator password.                                        | Local placeholder                                    | Local Compose only.                                                                                                                                                                                                                                                                                             |

Token authentication does not replace network restriction. Keep `/metrics` on a private network or behind an allowlisted proxy. Metrics are per process; the worker health port is separate from the API port.

## Tenant and cookies

| Variable                | Purpose                                                                                               | Default                                                          | Production requirement                                                                                                                                          |
| ----------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TENANT_BASE_DOMAIN`    | Base domain used to derive tenant subdomains. Lowercase hostname labels separated by dots or hyphens. | `app.localhost`                                                  | Set the real base domain.                                                                                                                                       |
| `SESSION_COOKIE_DOMAIN` | Cookie domain shared by tenant subdomains. Must equal `TENANT_BASE_DOMAIN` or be a subdomain of it.   | Development derives `.<TENANT_BASE_DOMAIN>`; unset in production | Set it explicitly in production when tenant subdomains must share a session. The schema rejects mismatches. A leading dot is not valid in the configured value. |

Cookie names and upload limits are code constants, not environment variables. Tenant isolation is enforced by the API from the authenticated context and by RLS; cookie visibility across subdomains is a usability choice, not the isolation boundary.

## Worker

| Variable                      | Purpose                                                        | Default                      | Production requirement                                                                                                                                                        |
| ----------------------------- | -------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WORKER_DATABASE_ROLE`        | Database role for the worker relay and tenant-scoped handlers. | `platform_worker`            | Set explicitly. Keep it separate from `platform_app`.                                                                                                                         |
| `WORKER_HEALTH_HOST`          | Worker health server bind address.                             | `0.0.0.0`                    | Set by the runtime; expose only to the probe network where possible. A production-like worker without `WORKER_METRICS_TOKEN` may only bind `127.0.0.1`, `::1` or `localhost`. |
| `WORKER_HEALTH_PORT`          | Worker health server port.                                     | `4010`                       | Set consistently with probes.                                                                                                                                                 |
| `WORKER_READY_FILE`           | Readiness marker file written when the worker has started.     | `/tmp/platform-worker-ready` | Set a writable path. Use a volume or lifecycle hook if the orchestrator checks file freshness.                                                                                |
| `PAYMENT_PROVIDER_API_KEY`    | Worker provider key (see the payments section).                | Unset                        | Required by the worker in production.                                                                                                                                         |
| `OTEL_SERVICE_NAME`           | Worker trace/metric service name.                              | `platform-worker`            | Set to `platform-worker` or a stable per-deployment name.                                                                                                                     |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Worker OTLP endpoint.                                          | Unset                        | Required operationally; not enforced by the worker schema.                                                                                                                    |

The worker shares `DATABASE_URL`, `REDIS_URL`, the S3 variables, `WEBHOOK_SECRET_ENCRYPTION_KEY`, `PAYMENT_PROVIDER`, `PAYMENT_PROVIDER_BASE_URL`, and `PAYMENT_PROVIDER_TIMEOUT_MS` with the API. It does not serve tenant HTTP requests and must not be exposed as a public API.

## Production checklist

Use [`.env.production.example`](../.env.production.example) as a starting point. Replace every placeholder; known placeholders intentionally fail validation.

- [ ] `NODE_ENV=production` and `SECURITY_PROFILE=production`. Neither is `development`.
- [ ] `WEB_PUBLIC_URL`, `API_PUBLIC_URL`, and every `WEB_ALLOWED_ORIGINS` entry are HTTPS and non-localhost.
- [ ] `DATABASE_URL` uses TLS; `DATABASE_ROLE=platform_app`; `WORKER_DATABASE_ROLE=platform_worker`; migrations have run.
- [ ] `REDIS_URL` uses TLS or a private network; staging and production do not share a Redis database.
- [ ] `S3_PROVIDER=s3`, the endpoint and bucket exist, and credentials are scoped to that bucket.
- [ ] `OIDC_ISSUER_URL`, client ID, secret, and redirect URI match the production provider; `OIDC_EMAIL_VERIFIED=require`.
- [ ] `PAYMENT_PROVIDER=stripe` or a real adapter, with a restricted API key and the provider webhook secret.
- [ ] `WEBHOOK_INBOUND_SECRET` and `WEBHOOK_SECRET_ENCRYPTION_KEY` are unique, random, and stored outside the repository.
- [ ] `INTERNAL_TENANT_SECRET` is set for the web app and `SESSION_COOKIE_DOMAIN` is a deliberate subdomain of `TENANT_BASE_DOMAIN`.
- [ ] `EMAIL_PROVIDER=http`, the bridge endpoint and token are set, and `EMAIL_FROM` is a verified sender.
- [ ] `METRICS_TOKEN` and `WORKER_METRICS_TOKEN` are set to a shared long random value; `/metrics` is network-restricted.
- [ ] `TRUST_PROXY=1` is paired with exact hops or CIDRs; `CSRF_STRICT=1`; `ALLOW_DEV_LOGIN=0`; `ALLOW_IN_MEMORY=0`.
- [ ] API and worker both start successfully with the final environment and report healthy.
- [ ] Secrets are in a secret manager and the key rotation runbook has an owner.

## Related docs

- [System context](architecture/system-context.md)
- [Tenant isolation](architecture/tenant-isolation.md)
- [Extending the platform](EXTENDING.md)
- [Translations and language policy](TRANSLATIONS.md)
- [Key rotation runbook](runbooks/key-rotation.md)
