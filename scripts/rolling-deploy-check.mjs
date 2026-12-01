#!/usr/bin/env node
// Rolling deploy check for expand-contract (deploy-half).
// Default mode talks to a real API and fails honestly when it cannot. It does
// not create branch fixtures: the API exposes no DELETE /v1/branches/{id}, so
// the check round-trips the description on an existing branch and restores it
// in a finally block instead of leaving test rows behind. Use --static for
// repository-only checks (no API), clearly labelled as such.
// Usage:
//   node scripts/rolling-deploy-check.mjs --api http://localhost:4000
//   SMOKE_SESSION_COOKIE=platform_session=... node scripts/rolling-deploy-check.mjs
//   SMOKE_BRANCH_SLUG=main node scripts/rolling-deploy-check.mjs  # pin the probed branch
//   node scripts/rolling-deploy-check.mjs --static
import { execSync } from 'node:child_process';
import { URL } from 'node:url';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const arg = (name, fallback) =>
  args
    .find((a) => a.startsWith(`--${name}=`))
    ?.split('=')
    .slice(1)
    .join('=') ?? fallback;

const api = process.env.API_URL || arg('api', 'http://localhost:4000');
const tenantHost = process.env.TENANT_HOST || 'acme.app.localhost';
// Node's fetch forbids overriding the Host header, so tenant-scoped requests go
// to the tenant hostname directly. A deployment that serves the API on another
// origin can set SMOKE_TENANT_API_URL instead of relying on host substitution.
const apiUrl = new URL(api);
const tenantApi =
  process.env.SMOKE_TENANT_API_URL ??
  `${apiUrl.protocol}//${tenantHost}${apiUrl.port ? `:${apiUrl.port}` : ''}`;
const production =
  process.env.NODE_ENV === 'production' ||
  flag('production') ||
  process.env.SMOKE_PRODUCTION === '1';

function log(msg) {
  console.log(`[rolling-deploy] ${msg}`);
}
function fail(msg) {
  throw new Error(msg);
}
function assert(condition, msg) {
  if (!condition) fail(msg);
}

async function readJson(response) {
  return response.json().catch(() => ({}));
}

async function authHeaders() {
  const cookie = process.env.SMOKE_SESSION_COOKIE || process.env.PLATFORM_SESSION_COOKIE;
  if (cookie) return { Cookie: cookie };
  const token = process.env.SMOKE_TOKEN;
  if (token) return { Authorization: `Bearer ${token}` };
  if (production) {
    fail(
      'production requires SMOKE_SESSION_COOKIE/PLATFORM_SESSION_COOKIE or SMOKE_TOKEN; dev-login is forbidden',
    );
  }
  const devLogin = await fetch(`${api}/v1/auth/dev-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ userId: process.env.SMOKE_DEV_USER || 'user-alice' }),
  });
  if (!devLogin.ok) fail(`dev-login ${devLogin.status}`);
  const setCookies =
    typeof devLogin.headers.getSetCookie === 'function'
      ? devLogin.headers.getSetCookie()
      : [devLogin.headers.get('set-cookie') ?? ''];
  const cookieHeader =
    setCookies
      .map((header) => header.split(';')[0])
      .find((value) => value?.startsWith('platform_session=')) ?? '';
  assert(cookieHeader, 'dev-login returned no session cookie');

  // dev-login creates a session without a selected organization; pin the
  // session to the tenant under test so the tenant-scoped calls resolve.
  const tenantSlug = process.env.SMOKE_TENANT_SLUG || tenantHost.split('.')[0];
  const switchResponse = await fetch(`${api}/v1/auth/switch-organization`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Cookie: cookieHeader },
    body: JSON.stringify({ slug: tenantSlug }),
  });
  if (!switchResponse.ok) fail(`switch-organization ${tenantSlug}: ${switchResponse.status}`);
  return { Cookie: cookieHeader };
}

async function listBranches(auth) {
  const response = await fetch(`${tenantApi}/v1/branches`, { headers: { ...auth } });
  assert(response.status === 200, `list branches ${response.status}`);
  const body = await readJson(response);
  assert(Array.isArray(body.data), 'list branches returned no data array');
  return body.data;
}

async function checkApi() {
  let live;
  try {
    live = await fetch(`${api}/health/live`);
  } catch (error) {
    fail(
      `API at ${api} unreachable (${error.message}). Start it or use --static for repository-only checks.`,
    );
  }
  if (!live.ok) fail(`API at ${api} not live (${live.status})`);

  const auth = await authHeaders();
  const headers = { ...auth, 'content-type': 'application/json' };
  const suffix = Date.now();
  const probeDescription = `rolling-deploy-probe ${suffix}`;

  const branches = await listBranches(auth);
  log(`OK list branches 200 — count ${branches.length}`);
  assert(branches.length > 0, 'no branch to probe; seed the tenant or set SMOKE_BRANCH_SLUG');

  const requestedSlug = process.env.SMOKE_BRANCH_SLUG;
  const target = requestedSlug
    ? branches.find((branch) => branch.slug === requestedSlug)
    : branches[0];
  assert(
    target?.id,
    requestedSlug
      ? `SMOKE_BRANCH_SLUG=${requestedSlug} is not in the branch list`
      : 'branch list is empty',
  );

  const previousDescription =
    typeof target.description === 'string' ? target.description : undefined;
  const previousName = target.name;
  log(`probe branch ${target.slug} (${target.id})`);

  let failure = null;
  try {
    // vN old client: an update that does not send description must keep working.
    const oldWrite = await fetch(`${tenantApi}/v1/branches/${target.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ name: previousName }),
    });
    assert(
      oldWrite.status === 200,
      `update without description: ${oldWrite.status} ${JSON.stringify(await oldWrite.json().catch(() => ({})))}`,
    );
    log('OK update without description 200 (vN write path)');

    // vN+1 new client: write the description and read it back through the list.
    const newWrite = await fetch(`${tenantApi}/v1/branches/${target.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ description: probeDescription }),
    });
    const newBody = await readJson(newWrite);
    assert(
      newWrite.status === 200,
      `update with description: ${newWrite.status} ${JSON.stringify(newBody)}`,
    );
    assert(
      newBody.branch?.description === probeDescription,
      `update response lost the description: ${JSON.stringify(newBody.branch)}`,
    );
    log('OK update with description round-trips (vN+1 write path)');

    const reread = (await listBranches(auth)).find((branch) => branch.id === target.id);
    assert(reread, 'probed branch vanished from the list');
    assert(
      reread.description === probeDescription,
      `description missing from the list (got ${JSON.stringify(reread.description)}) — check dual-read`,
    );
    log('OK description visible in list (COALESCE dual-read)');
  } catch (error) {
    failure = error;
  } finally {
    try {
      // An absent description is restored as the empty string: PATCH cannot
      // send null, and leaving the probe value behind would be a residue.
      const restoredDescription = previousDescription ?? '';
      const restore = await fetch(`${tenantApi}/v1/branches/${target.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ name: previousName, description: restoredDescription }),
      });
      const restoreBody = await readJson(restore);
      assert(restore.status === 200, `restore failed: ${restore.status}`);
      assert(
        restoreBody.branch?.description === restoredDescription,
        'restore did not round-trip the original description',
      );
      log(`OK restored ${target.slug}`);
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure) throw failure;

  log('PASS rolling deploy check (HTTP) — description round-trip verified, no fixtures left');
}

async function staticCheck() {
  const { readFileSync, readdirSync } = await import('node:fs');
  const migrationsDir = 'packages/db/migrations/schema';
  const migrations = readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  assert(migrations.length > 0, 'no schema migrations found');
  const currentMigration = migrations[migrations.length - 1];
  const currentSql = readFileSync(`${migrationsDir}/${currentMigration}`, 'utf8');
  const destructive = /\b(?:drop\s+(?:table|column)|truncate(?:\s+table)?)\b/iu.test(currentSql);
  const contract = /^\s*--\s*contract\b/im.test(currentSql);
  assert(
    !destructive || contract,
    `current migration ${currentMigration} is destructive without a -- contract marker`,
  );
  log(`OK current migration ${currentMigration} is a reviewed expand/contract step`);

  const descriptionMigration = '0012_expand_branch_description.sql';
  const expand = readFileSync(`${migrationsDir}/${descriptionMigration}`, 'utf8');
  assert(
    expand.includes('add column if not exists description'),
    'branch-description expand migration missing description',
  );
  log(`OK branch-description expand (${descriptionMigration}) still present`);

  const schema = readFileSync('packages/db/src/schema.ts', 'utf8');
  assert(schema.includes('description'), 'schema.ts missing description');
  log('OK schema.ts includes description (expand ready)');

  const appBranches = readFileSync('apps/api/src/app.ts', 'utf8');
  const persistent = readFileSync('apps/api/src/persistent-identity-store.ts', 'utf8');
  assert(
    /coalesce/i.test(appBranches) || /coalesce/i.test(persistent),
    'dual-read should use COALESCE (app.ts or persistent-identity-store.ts)',
  );
  log('OK dual-read (COALESCE) present');

  const openapi = readFileSync('docs/api/openapi.yaml', 'utf8');
  assert(
    openapi.includes('/v1/branches:') && openapi.includes('description'),
    'openapi missing branches description',
  );
  log('OK openapi includes branches description');

  try {
    execSync('node scripts/analyze-migrations.mjs', { stdio: 'inherit' });
  } catch {
    fail('analyze-migrations failed');
  }
  log(`OK analyze-migrations validates the chain through ${currentMigration}`);
  log('INFO static mode does not exercise a running API or old/new versions');
  log(
    `PASS static expand-contract checks at current migration ${currentMigration} (NOT a rolling deploy proof)`,
  );
}

try {
  if (flag('static') || flag('dry-run')) {
    await staticCheck();
  } else {
    await checkApi();
  }
} catch (error) {
  console.error(`[rolling-deploy] FAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
