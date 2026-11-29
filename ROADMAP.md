# Roadmap

This roadmap describes direction, not commitments. Priorities may change based
on security work, contributor capacity, and feedback in issues. The current
release line is `0.1.0`; see [CHANGELOG.md](CHANGELOG.md) for what has shipped.

The main theme is generalization: separate the reusable platform core from the
Operations Hub reference modules, make integrations replaceable, and package the
project for an OSS release.

## Now

- **Release `v0.2.0`.** Tag the hardening work, publish release notes and the
  SBOM/provenance artifacts, and add the aggregator check to branch protection.

## Next

- **Extract core and reference modules.** Land the module split, move the
  Operations Hub sample and seed data into `examples/operations-hub/`, and update
  architecture documentation and imports.
- **Release automation.** Adopt a tag-driven release process with changelog
  generation, supported-versions policy, SBOM generation, and build provenance.
- **Documentation checks.** Run the documentation link checker in CI and add a
  language policy for English and Spanish content.
- **Apply tenant settings to the shell.** Use the stored display name, primary
  colour and locale as the tenant default, with an explicit precedence against
  the language cookie, and cover it with E2E.
- **Contract the legacy organization helpers.** After the rolling deploy that
  introduced migration `0033`, drop the two `SECURITY DEFINER` organization
  lookup helpers and remove their grants.

## Recently completed

- **Tenant settings (2026-11-29).** `tenant_settings` stores locale, timezone
  and branding per tenant with RLS and audit; `GET/PATCH /v1/settings` and the
  `/settings` admin page expose it, with read-only access for non-updaters.
- **UI localisation (2026-11-29).** Every signed-in page, status badge, loading
  state and error boundary now renders from the `en`/`es` catalog, with number
  and date formatting driven by the request locale.
- **OSS packaging cleanup (2026-11-29).** The historical plan moved to
  `docs/internal/`, `CITATION.cff` was added, and CODEOWNERS names the
  security/API/web/database paths explicitly. A second maintainer is still the
  release blocker for `v0.2.0`.
- **Web invitation acceptance (2026-11-29).** Invitation emails link to the
  organization subdomain, `/invitations/<token>` survives sign-in through a
  short-lived return cookie, and the API distinguishes invalid tokens from
  email mismatches.
- **Shell i18n (2026-11-29).** English default with a Spanish locale, a
  request-scoped resolver (cookie, `Accept-Language`, `DEFAULT_LOCALE`), and a
  type-checked message catalog.
- **Users RLS and invoker membership (2026-11-29).** Migration `0033` forces RLS
  on `users`, moves the membership helper off `SECURITY DEFINER`, and propagates
  `app.user_id` through the tenant context.

## Later

- **OSS release.** Publish a tagged, documented `0.2.0` release with release
  notes, upgrade guidance, and supported-version guarantees.
- **Extension surface.** Publish a ports-and-adapters guide, provider contract
  tests, and a worked custom-provider example so forks can replace payment,
  storage, OIDC, queue, and email integrations by documentation alone.
- **Configuration reference.** Document every environment variable, its default,
  production requirements, and fail-closed behavior.
- **Translations and docs site.** Maintain English and Spanish documentation at
  declared parity, with ownership and staleness rules.
- **Sustainability.** Add a second maintainer, keep a quarterly claims and status
  review, and publish a security-patch cadence.

## Not planned

Full SaaS billing, a mobile application, BI tooling, and collaborative editing
remain out of scope for the platform core. See [SECURITY.md](SECURITY.md) for the
security scope and [docs/tour.md](docs/tour.md) for the reference tour.
