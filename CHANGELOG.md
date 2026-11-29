# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Versions are release tags; the current package version is `0.1.0`.

## [Unreleased]

### Added

- Order checkout can link an active inventory reservation (`reservationId`) in
  the same transaction as the order; the worker consumes it on payment, and
  explicit `release`/`consume` endpoints cover the remaining transitions.
- Pluggable email delivery through `@platform/notifications` (noop, console and
  HTTP adapters) with an invitation template and best-effort delivery.
- Configurable product branding (`APP_NAME`, `SUPPORT_EMAIL`) and a signed
  tenant-header proof between edge middleware and the BFF.
- Keyset pagination (`limit`, `cursor`, `nextCursor`) for orders and inventory
  reservations, plus an ISO-4217 currency allowlist in the domain package.
- Fail-closed `SECURITY_PROFILE`, `SESSION_COOKIE_DOMAIN` validation, and
  rate limits for OIDC login/callback.
- Alertmanager with a local receiver, `up`/`absent` rules for API, worker,
  PostgreSQL and metric pipelines, authenticated Prometheus scrapes, and a
  tag-driven release workflow with SBOM and provenance.
- Configuration, extension and translation guides, a production environment
  template, and the consolidated 2026-11-28 deep audit.
- `CITATION.cff` with software citation metadata, and a `docs/internal/`
  section for the historical implementation plan so the public root stays
  product-facing.
- Per-tenant settings (`tenant_settings`, `GET/PATCH /v1/settings`, `/settings`)
  for locale, timezone, display name, primary colour and logo URL, with RLS,
  validation, audit and read-only access for roles without `organization:update`.
- Web invitation acceptance: `/invitations/<token>` renders on the tenant
  subdomain, survives sign-in through a short-lived return cookie (dev login
  and OIDC), confirms the membership through a server action, and reports
  invalid versus mismatched-email invitations separately.
- English/Spanish UI message catalog with a cookie, `Accept-Language` and
  `DEFAULT_LOCALE` resolver; the signed-in shell, sign-in page, invitation page,
  tenant 404 and every signed-in page (dashboard, branches, orders, inventory,
  files, members), plus status badges and error boundaries, now use it. Number
  and date formatting follows the resolved locale.

### Changed

- `POST /v1/orders` binds idempotency keys to the acting principal, normalizes
  currency, and resolves repeated payment webhooks by `provider_ref` first.
- The web BFF re-validates tenant hosts, enforces full-origin CSRF checks,
  constrains proxied content types and body size, and times out upstream calls.
- Invitation emails now link to the organization subdomain, and
  `POST /v1/members/invitations/:token/accept` returns `INVITATION_INVALID` or
  `INVITATION_EMAIL_MISMATCH` instead of a generic `BAD_REQUEST`.
- Tenant context propagates the authenticated principal as `app.user_id` for
  every tenant-scoped transaction, so user-scoped RLS policies and audit
  attribution see the caller.
- Worker shutdown now releases owned leases and exits non-zero when the drain
  fails; failed maintenance windows retry under fresh deterministic ids.
- Documentation is now English-canonical with a Spanish mirror; the historical
  interview demo became a product tour with an explicit claims policy.

### Fixed

- Outbox dead-letters preserve the real payload; bookkeeping failures can no
  longer roll back already-published chunks.
- OIDC callbacks clear the one-shot state cookie on every exit and compare the
  state in constant time.
- `platform_worker` is `NOINHERIT`; `platform_auth` no longer holds delete
  grants on organizations or memberships.
- Inventory identifiers are validated before PostgreSQL casts, and reservation
  quantity is enforced in both store implementations.

### Security

- Developer login only works from loopback and a local public origin.
- A session cookie is always CSRF-checked, even when a Bearer header is present.
- Tenant headers injected by middleware are HMAC-signed and verified by the BFF.
- `users` now has `FORCE ROW LEVEL SECURITY`: tenant connections read only their
  own identity and active co-members, and only when the caller is an active
  member of the tenant.
- `platform_list_my_memberships()` is `SECURITY INVOKER` and no longer depends on
  its owner bypassing RLS; the old argument-taking helper was removed.
- The two organization lookup helpers remain `SECURITY DEFINER` only for rolling
  deploy compatibility, with a pinned `search_path`, and are deprecated for the
  next contract release.

## [0.1.0] - 2026-11-28

The initial pre-release baseline. No Git tag or GitHub Release exists for this
version yet.

### Added

- Multi-tenant API, web BFF, and worker applications with shared authentication,
  contracts, database, domain, observability, and testing packages.
- Tenant isolation using PostgreSQL row-level security, tenant-scoped audit
  logging, webhook signing, rate limiting, and circuit breakers.
- Docker Compose development stack, CI for quality, unit, integration, security,
  and end-to-end checks, and operational documentation.

[Unreleased]: https://github.com/Francisco-cor/multi-tenant-platform/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Francisco-cor/multi-tenant-platform/releases/tag/v0.1.0
