# Implementation notes

## B-39 — `processed_jobs` dedupe key scope (deferred)

**Status:** not fixed here. The fix is not contained in `packages/db`; it needs a
coordinated worker change and a rolling-deploy window.

**Current state.** `processed_jobs.job_id` is the global primary key
(`0016_processed_job_leases.sql` keeps the `0008_outbox.sql` definition), while
every read, reclaim and release filters by `(job_id, tenant_id)`. Both writers
assume the global key:

- `packages/db/src/jobs/processedJobs.ts:37` —
  `on conflict (job_id) do update ...`
- `apps/worker/src/dedup.ts:239` —
  `on conflict (job_id) do nothing`

If a producer ever emits a job id without the tenant in it (both queue
implementations accept a caller-supplied `jobId`), two tenants collide on the
primary key. The second tenant's insert hits the conflict target, the
`on conflict` branch finds no row it may touch, and the read-back is filtered by
`tenant_id`, so `claimJob` returns `in_progress` forever with no metric. Today
it is latent because `deterministicJobId` includes the tenant, but the table
and the code disagree about the key.

**Why it cannot be fixed from `packages/db` alone.** Replacing the primary key
with `unique (tenant_id, job_id)` without touching the two `on conflict
(job_id)` statements makes PostgreSQL raise `42P10` (no unique or exclusion
constraint matching the `ON CONFLICT` specification), so the worker stops
processing jobs as soon as the migration is applied. The worker change is the
semantic half of the fix: a cross-tenant id collision must become an explicit
error or a tenant-scoped claim, not `in_progress`.

**Proposed change (separate PR).**

1. New migration `schema/0037_processed_jobs_tenant_scope.sql`:
   `alter table processed_jobs drop constraint processed_jobs_pkey;` then add
   `unique (tenant_id, job_id)` (build the supporting index `concurrently` in
   `indexes/` first if the table is hot). Keep the old `job_id` index if any
   lookup still uses it.
2. `packages/db/src/jobs/processedJobs.ts`: change the conflict target to
   `on conflict (tenant_id, job_id)`.
3. `apps/worker/src/dedup.ts`: the same change, and after a conflict where the
   existing row belongs to another tenant, raise a typed error instead of
   returning `in_progress` (otherwise the livelock survives the key change).
4. Rolling deploy: old pods still use `on conflict (job_id)`. Apply the
   migration only after the new worker image is serving, or add a compatibility
   index first and drop the old primary key in a later migration.
5. Tests: extend `apps/worker/src/dedup.test.ts` and the worker integration
   suite with two tenants sharing one job id; assert the first claims, the
   second fails loudly, and neither gets `in_progress` indefinitely.

**Verification when implemented:** `pnpm --filter @platform/db test:integration`,
`pnpm --filter @platform/worker test`, and
`RUN_WORKER_INTEGRATION=1 .artifacts/toolchain/verify.sh workerint`.

## Applied migrations are not rewritten (B-03 / B-13)

`indexes/0007_tenant_composite_fks.sql` and `schema/0031_order_reservation_link.sql`
are byte-identical to `main` on purpose. The runner hashes applied migrations
and refuses to start when one changes (`migration_checksum_mismatch`), so
editing them would break every existing database on its next migrate and force
operators to hand-patch `schema_migrations`. A reference platform does not
rewrite applied history.

Instead, two new files carry the repair and both applied files stay untouched:

- `schema/0030b_reservation_order_fk_relink.sql` is the ordering shim. It
  sorts between `schema/0030` and `schema/0031`, and when 0031 is still
  pending it drops whatever constraint already owns
  `inventory_reservations_order_fk`, so 0031's unguarded add cannot hit
  `42710`. It never adds a constraint. When 0031 is already recorded it is a
  no-op, so the existing FK stays in place for 0036's transaction.
- `schema/0036_inventory_reservation_order_fk_scope.sql` installs the strict
  composite FK and validates it.

The states this covers:

- **Fresh install:** 0030b is a no-op; 0031 creates the weak single-column FK;
  0036 (schema phase) drops it and, because `orders(tenant_id, id)` is not
  unique yet, leaves the add to `indexes/0007`, which creates the unique
  target and installs the composite FK because the name is now free.
- **Upgrade with 0007 applied and 0031 still pending** (migrated between
  2026-11-13 and 2026-11-28): 0030b drops the composite FK created by 0007,
  0031 adds the weak FK without a collision, and 0036 replaces it with the
  composite FK and validates it.
- **Upgrade with both applied:** 0030b is a no-op; 0031 is skipped because it
  is recorded; 0036 drops the weak FK and installs and validates the
  composite FK.

0036 is transactional, so a validation failure aborts the deploy and rolls its
own changes back instead of leaving a NOT VALID constraint behind. On the
both-applied path the old constraint is still present after such an abort
because 0030b left it alone. Violating rows are reported, never deleted.

0007 still drops and re-adds the three tenant FKs when it runs, but that path
now only executes on a fresh install over empty tables; rewriting an applied
migration to avoid a no-op rebuild is not worth breaking checksums for. B-13's
actual risk (a silently NOT VALID constraint on a live database) is caught by
0036, which validates every constraint 0007 owns that is still NOT VALID and
aborts on failure, and by the catalog invariant test, which fails if any FK is
left NOT VALID.

## API authorization hardening (B-07, B-14, B-18, B-32, B-33, L-01, L-02, L-03, L-04, L-07)

**UI follow-up (out of scope: `apps/web/` is owned by another workstream).**
`apps/web/lib/permissions.ts` keeps its own copy of the permission strings. It
was not updated, so it does not know about `api_keys:*`, `flags:*` or `dlq:*`.
No current web screen calls the newly gated routes, so nothing breaks today;
any future API-key, feature-flag or DLQ admin screen must add those strings (or
import them from `@platform/domain`, which the web app does not depend on yet).

**Machine credentials no longer reach flags or the DLQ (deliberate).**
`flags:*` and `dlq:*` are not part of `ApiKeyScope`, and those operations no
longer advertise `apiKeyAuth` in OpenAPI. An integration that used an
`audit:read` key to update a flag or replay a DLQ entry must move to a human
session. This is the intended consequence of replacing the borrowed
`audit:read` gate with dedicated permissions; announce it before deploying.

**`file.ready` is no longer accepted on webhook endpoints.**
It is an automation trigger alias whose canonical event is `file.created`, so
subscribing to it never delivered anything. Existing endpoint rows are not
rewritten (the fan-out only matches concrete event types and wildcards), but a
create or PATCH that resubmits `file.ready` now returns 400.

**`x-permission` was not added to the OpenAPI operations.**
The route → permission invariant lives in `apps/api/src/route-permissions.ts`
and `route-permissions.test.ts`. If the spec is annotated later, wire
`scripts/check-openapi.mjs` to compare `x-permission` with the manifest, the
same way it now compares the `ApiKeyScope`/`WebhookEventType` enums with the
TypeScript allowlists.

**B-07 is a behaviour change for existing keys.**
A key whose frozen scope is wider than its owner's current role now returns 403
instead of working. That is the point of the fix; mention it in the release
notes (this branch does not edit `CHANGELOG.md`).

## CI and developer tooling (F-08, F-11, F-24, F-24b, F-25, F-28, F-29)

**F-11 — every script self-test runs.** `test:scripts` is now
`node --test "scripts/*.test.mjs"` (the double quotes let Node expand the glob
on Windows too). The suite goes from 28 to 36 tests; the eight
`scripts/check-openapi.test.mjs` cases now execute in `quality` and locally.
`docs/api/README.md` says so instead of advertising a command CI did not run.

**F-24 — the link checker covers the published root docs.** The roots are built
from every root `*.md`, plus `docs/` and `.github/`. The scan goes from 72 to 86
markdown files with no broken links. Dated `IMPLEMENTATION_PLAN_*.md` files are
deliberately not gated: they are session work plans, not published docs, and
their provisional paths belong to the docs lane (F-09 deletes the 2026-11-28
plan; WS-10 owns the 2026-12-01 plan and creates
docs/audit/2026-12-01-second-pass.md). The two files currently carry four
known dangling references, all listed here for the lead rather than fixed in
this branch: packages/db/migrations/schema/0024..0028 and docs/demo.md in
IMPLEMENTATION_PLAN_2026-11-28.md, and
docs/audit/2026-12-01-second-pass.md plus docs/second-pass in
IMPLEMENTATION_PLAN_2026-12-01.md. The checker prints which dated plans it
skipped so the exclusion is visible.

**F-24b — CI runs the checker.** `quality` has a `Docs link check` step
(`node scripts/check-docs-links.mjs`) after the formatting check. It needs no
network or services, and `quality` was already in `ci-gate.needs`, so the
aggregator needs no change; action pins, permissions and fork semantics are
untouched.

**F-25 — all failure scenarios are indexed.** `docs/README.md` now lists all 16
files under `docs/failure-scenarios/` (the five missing ones were
`cache-rate-limit`, `cache-stale`, `hot-tenant`, `observability-trace` and
`webhooks`), and the section no longer says "Destacados" while linking a subset.

**F-28 — the rolling deploy check is conclusive and leaves no fixtures.** The
API has no `DELETE /v1/branches/{id}` route, so the previous create-and-abandon
approach cannot be made clean over HTTP. The check now probes one existing
branch (or `SMOKE_BRANCH_SLUG`): it writes without `description` (old-client
path), writes with it (new-client path), re-reads the list (COALESCE dual-read)
and restores the original description in `finally`. The two dual-read `WARN`s
are now failures, and `fail()` throws so cleanup always runs. The static check
now reports and validates the current migration (0036 today) instead of relying
only on the 2025-era `0012`; a destructive current migration without a
`-- contract` marker fails. Tenant-scoped requests use the tenant hostname
because Node's `fetch` forbids overriding `Host`; `SMOKE_TENANT_API_URL` covers
deployments that serve the API on another origin.

**F-29 — the build cache tracks the web environment.** The `build` task declares
`SECURITY_PROFILE`, `INTERNAL_TENANT_SECRET`, `SESSION_COOKIE_DOMAIN`,
`TENANT_BASE_DOMAIN`, `API_INTERNAL_URL`, `API_PUBLIC_URL`, `TENANT_ALLOWLIST`,
`APP_NAME`, `SUPPORT_EMAIL`, `SUPPORTED_LOCALES`, `DEFAULT_LOCALE`, `STANDALONE`
and `WEB_PUBLIC_URL`, matching the `process.env` reads in
`apps/web/lib/{config,posture}.ts`, `apps/web/next.config.ts` and
`apps/web/app/layout.tsx`. `test:integration` also declares
`RUN_WEB_INTEGRATION`.

**F-08 — the web integration target exists.** Added
`apps/web/vitest.integration.config.ts`, gated on `RUN_WEB_INTEGRATION=1` with
`passWithNoTests`, instead of dropping the script. Keeping the script means the
documented root `pnpm test:integration` exercises the same workspace set as the
other packages, and a future web integration test has a target without another
root-script edit; the config exits 0 today because there are no
`lib/**/*.integration.test.ts` files yet. Verified with
`pnpm --filter @platform/web test:integration` and the root
`pnpm test:integration`.

## Worker/outbox reliability (B-05, B-08, B-12, B-17, B-22, B-28, B-29, B-38, B-40)

**B-05 — failed jobs are re-queued, not dead-lettered by the relay.** The
relay now distinguishes "the id is owned" from "the job will run": waiting,
active, delayed and completed count as published; failed is re-queued in place
with `Job.retry('failed', { resetAttemptsMade: true })` (one atomic Redis
script, no remove/add race between relay replicas). Re-queueing rather than
dead-lettering preserves the work, and if the fresh attempt budget is exhausted
again the job processor's normal final-failure path writes a `dlq_jobs` row and
records the failure metric, so the failure is visible even though the outbox
row is already `done`. A failed job that cannot be re-queued, or a state that
cannot be read, is a publish failure: the outbox event stays pending and
follows the existing attempts/dead-letter policy instead of being marked done.
`QueueAddResult.state` is optional so third-party queue adapters that cannot
report state keep the pre-fix duplicate semantics.

**B-08 — the stuck-handler grace is 5 s.** A handler that has not settled
5 s after its deadline aborts the processor with `JobHandlerStuckError`; the
queue wrapper defers the redelivery exactly like a timeout. The `processed_jobs`
lease is deliberately **not** released, because the hung promise may still
commit side effects; it expires with the normal 5-minute lease. Handlers must
therefore stay idempotent (they already are, via `processed_jobs` and the
outbox dedupe). `JOB_HANDLER_STUCK_GRACE_MS` is a code constant rather than an
env var: it is a correctness bound, not a deployment tuning knob.

**B-12 — `lastUsedAt` is approximate by one 60 s window.** The write is a
single conditional `UPDATE` evaluated by the database, so concurrent replicas
cannot each queue one. The first use is always recorded; the API schema now
documents the approximation and that `audit_log`, not this column, is the audit
record. The in-memory adapter applies the same window so both adapters keep the
same contract.

**B-17 — cross-tenant prefix collisions retry the transaction.** The RLS-scoped
pre-check is kept (it catches same-tenant collisions cheaply), but a collision
against the global `api_key_prefix_unique` index is detected through Drizzle's
wrapped error and retried with fresh candidates; a failed INSERT aborts the
Postgres transaction, so the retry has to be transaction-wide. `rotate` gets
the same treatment. `PersistentApiKeyStore` accepts an injectable candidate
generator purely so the integration test can force the collision; production
construction still defaults to the CSPRNG.

**B-22 — request ids.** `genReqId` now uses `sanitizeRequestId`: a client id
matching `^[A-Za-z0-9._:-]{1,128}$` is kept, anything else becomes a server
UUID. This only changes the `request.id` used by audit/log/response; the
correlation context already sanitised its own copy.

**B-28 / B-29 — one metrics token path.** There is one env source,
`METRICS_TOKEN` (the name the config schema requires), and one constant-time
helper, `isMetricsRequestAuthorized`. The worker keeps reading
`WORKER_METRICS_TOKEN` for its own listener because that variable is outside
the worker schema; deploy both to the same value. Both `/metrics` endpoints now
accept `Authorization: Bearer` or `x-metrics-token` (the header set was already
part of the shared helper). `METRICS_AUTH_TOKEN` is gone and is asserted not to
authenticate. A production-like worker that would bind a non-loopback
`WORKER_HEALTH_HOST` without a token now exits instead of warning; loopback
binds and local development are unchanged.

**B-38 — scheduler readiness.** A scheduler tick is unsuccessful when any
maintenance window is observed in `failed` state (the base job or a retry
generation), so the scheduler heartbeat stops refreshing when maintenance jobs
keep dying rather than when enqueueing fails. Readiness still needs
`schedulerStaleMs` (120 s) without a successful tick, which absorbs a single
failed window but not the B-01 pattern where every task fails. The queue/Redis
health probe is cached for 5 s so k8s probes stop paying a Redis ping per
scrape. The finding's optional "failed-job counter per task" was not added:
the window state is the same information without another Redis scan, and the
conjunction over the tasks (including the long-window `gc_files` and
`redrive_dead_letter`) is what detects the all-tasks-failing case.

**B-40 — redrive is bounded by the DLQ replay count.** The redrive selects
only events whose pending `dlq_jobs` row has `replay_count <
OUTBOX_REDRIVE_MAX_REPLAYS` (default 3, overridable per call) and truncates the
accumulated `redrive:` marker to 500 characters. The join uses the event id
both DLQ writers store in the payload; the alternative — computing the
deterministic job id in SQL — would copy the hash algorithm a third time, and
matching in application code would let exhausted events starve the ordered
batch. Consequence: a `dead_letter` event with no pending DLQ row (for example
one whose row was discarded) is no longer redriven by the maintenance task; the
operator replay route is per DLQ row anyway. To give an event a new budget,
reset its row's `replay_count` (or call the function with a larger
`maxReplays`).
