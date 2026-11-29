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
- **Web invitation acceptance.** Deliver invitations through the email adapter
  and add the `/invitations/<token>` page and action in `apps/web`.
- **UI localisation.** Extract the remaining Spanish UI strings into a message
  catalog and add an English locale; the shell branding is already configurable.
- **Tenant settings.** Add per-tenant branding/locale/timezone storage and API
  on top of the existing feature flags, without hardcoding a vertical.

## Next

- **Extract core and reference modules.** Land the module split, move the
  Operations Hub sample and seed data into `examples/operations-hub/`, and update
  architecture documentation and imports.
- **Implement the email adapter.** Add the adapter contract, a local/test
  provider, tests for retries and redaction, and a configuration reference.
- **Implement tenant settings.** Add the schema, API, defaults, validation, and
  admin UI for the settings defined in the design, with negative isolation
  tests.
- **Release automation.** Adopt a tag-driven release process with changelog
  generation, supported-versions policy, SBOM generation, and build provenance.
- **Documentation checks.** Run the documentation link checker in CI and add a
  language policy for English and Spanish content.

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
