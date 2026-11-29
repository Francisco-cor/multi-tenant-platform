# Governance

This document describes how decisions are made in the multi-tenant platform
repository and how maintainers are appointed. It is intentionally lightweight
because the project currently has a single maintainer; the model is written to
scale to more maintainers without changing the contribution flow.

## Current state

As of 2026-11-28 the project has one maintainer, [@Francisco-cor](https://github.com/Francisco-cor).
The maintainer roster is kept in [MAINTAINERS.md](MAINTAINERS.md). There are no
organization teams or hidden decision-making bodies; all project decisions are
recorded in public issues, pull requests, or release notes, except security
reports handled privately as described in [SECURITY.md](SECURITY.md).

## Roles

- **Contributor** — anyone who opens an issue or pull request or improves the
  documentation. Contributors do not need prior approval to propose changes.
- **Reviewer** — a contributor trusted to review changes in one or more areas.
  Reviewers can leave approving reviews but cannot merge or publish releases.
  There are no reviewers appointed yet.
- **Maintainer** — a reviewer with merge, release, and security-response
  responsibilities. Maintainers are listed in [MAINTAINERS.md](MAINTAINERS.md)
  and mapped in [CODEOWNERS](.github/CODEOWNERS).
- **Lead maintainer** — coordinates releases, security reports, and
  appointments, and breaks ties when maintainers disagree.

## Decision making

1. **Lazy consensus.** Proposals are made in a public issue or pull request.
   If no maintainer objects within 72 hours, a maintainer may proceed. Anything
   that changes tenant isolation, authentication, data handling, licensing, or
   public APIs needs explicit maintainer approval even if nobody objects.
2. **Maintainer judgment.** When consensus is not reached, maintainers decide
   and explain the rationale in the issue or pull request. The lead maintainer
   breaks ties.
3. **Reversible first.** Prefer changes that can be reverted. Breaking changes
   require a changelog entry, migration notes, and a major or minor version bump
   according to the release policy in [CHANGELOG.md](CHANGELOG.md).
4. **Security stays private.** Vulnerability reports and their fixes follow
   [SECURITY.md](SECURITY.md) and are not discussed in public until disclosure.
5. **No voting by default.** If the project grows to several maintainers, a
   simple majority of active maintainers is sufficient for ordinary decisions;
   the lead maintainer breaks ties.

## Becoming a maintainer

A contributor may be nominated by an existing maintainer after a sustained
record of reviews and merged contributions that follow this repository's
quality, security, and conduct expectations. The nomination is a public issue
with a 7-day comment period. With one maintainer, that maintainer appoints the
new maintainer after the comment period. New maintainers are added to
`MAINTAINERS.md` and `.github/CODEOWNERS` in the same pull request.

## Removing a maintainer

A maintainer may step down at any time by opening a pull request that updates
`MAINTAINERS.md` and `.github/CODEOWNERS`; emeritus status is recorded when the
person asks for it. A maintainer may be removed for sustained inactivity
(12 months without review or contribution), repeated violations of the
[Code of Conduct](CODE_OF_CONDUCT.md), or security negligence, after a public
issue and a 7-day comment period. With one maintainer, removal of the sole
maintainer is not possible until a second maintainer is appointed; the project
should avoid that single point of failure.

## Changes to this document

Governance changes use the same pull-request flow with a 7-day public comment
period and a changelog entry. This document was adopted on 2026-11-28.

## License and contribution terms

The project is licensed under the MIT License; see [LICENSE](LICENSE). There is
no Contributor License Agreement. Every commit must be signed off with
`git commit -s` to certify the Developer Certificate of Origin 1.1
(<https://developercertificate.org/>). Contributors retain copyright and grant
the project the rights described by the MIT License.
