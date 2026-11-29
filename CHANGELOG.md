# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Versions are release tags; the current package version is `0.1.0`.

## [Unreleased]

### Added

- Community health and governance files: Code of Conduct, support guide,
  governance and maintainer roster, changelog, and roadmap.
- Structured issue templates, a pull request template with a sign-off checkbox,
  and issue configuration that routes security reports to private advisories.
- Package description, repository, homepage, bug tracker, keywords, and SPDX
  license metadata.
- Grouped weekly Dependabot updates for npm dependencies, GitHub Actions, and
  Docker images, preserving SHA-pinned Actions.

### Changed

- Recorded the 2026-11-28 OSS readiness audit and the packaging/generalization
  plan. The audit found incomplete package metadata, placeholder ownership and
  security contacts, missing community-health files, and no dependency update
  automation; this release line addresses the packaging items.
- Replaced placeholder team handles in CODEOWNERS and SECURITY.md with the
  repository owner, `@Francisco-cor`.

### Security

- Removed placeholder security and DPO email addresses. GitHub Security
  Advisories is now the only published private reporting channel until a real
  address exists.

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
