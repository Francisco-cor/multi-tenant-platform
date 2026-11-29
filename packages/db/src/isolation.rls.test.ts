import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertRoleIsUnprivileged,
  createDatabase,
  withAuthTransaction,
  withTenantTransaction,
  type DatabaseHandle,
} from './database.js';

const runIntegration = process.env.RUN_DB_INTEGRATION === '1';
const configuredConnectionString = process.env.DATABASE_URL;
const connectionUrl = configuredConnectionString ? new URL(configuredConnectionString) : null;
connectionUrl?.searchParams.delete('schema');
const connectionString = connectionUrl?.toString();
const suite = runIntegration && connectionString ? describe : describe.skip;

function sqlState(error: unknown): string | undefined {
  // drizzle wraps driver errors (DrizzleQueryError); the SQLSTATE lives on the
  // cause chain, so walk it instead of reading only the top-level object.
  let current = error as { code?: unknown; cause?: unknown } | undefined;
  for (let depth = 0; depth < 6 && current; depth += 1) {
    if (typeof current.code === 'string') return current.code;
    current = current.cause as { code?: unknown; cause?: unknown } | undefined;
  }
  return undefined;
}

suite('postgres RLS — last barrier (platform_app without tenant)', () => {
  let admin: ReturnType<typeof postgres>;
  let appDb: DatabaseHandle;
  let authDb: DatabaseHandle;
  let tenantA: string;
  let tenantB: string;
  let userA: string;
  let userB: string;
  let userC: string;
  let branchA: string;
  let branchB: string;
  let productA: string;
  let productB: string;
  let appClient: ReturnType<typeof postgres>;

  async function tenantFailure(
    context: { tenantId: string; requestId: string; userId?: string },
    expected: string,
    run: (tx: Parameters<Parameters<typeof withTenantTransaction>[2]>[0]) => Promise<unknown>,
  ): Promise<void> {
    let caught: unknown;
    try {
      await withTenantTransaction(appDb, context, run);
    } catch (error) {
      caught = error;
    }
    expect(sqlState(caught)).toBe(expected);
  }

  beforeAll(async () => {
    if (!connectionString) throw new Error('DATABASE_URL required');
    admin = postgres(connectionString, { max: 1, prepare: false });
    appDb = createDatabase(connectionString, { role: 'platform_app', maxConnections: 2 });
    authDb = createDatabase(connectionString, { role: 'platform_auth', maxConnections: 2 });
    appClient = postgres(connectionString, { max: 1, prepare: false });

    tenantA = crypto.randomUUID();
    tenantB = crypto.randomUUID();
    userA = crypto.randomUUID();
    userB = crypto.randomUUID();
    userC = crypto.randomUUID();
    branchA = crypto.randomUUID();
    branchB = crypto.randomUUID();

    await admin`
      insert into users (id, oidc_issuer, oidc_subject, email, display_name)
      values (${userA}::uuid, 'rls-test', ${`a-${userA}`}, 'a@rls.test', 'A'),
             (${userB}::uuid, 'rls-test', ${`b-${userB}`}, 'b@rls.test', 'B'),
             (${userC}::uuid, 'rls-test', ${`c-${userC}`}, 'c@rls.test', 'C')
    `;
    await admin`
      insert into organizations (id, slug, name)
      values (${tenantA}, ${`rls-a-${tenantA.slice(0, 8)}`}, 'RLS A'),
             (${tenantB}, ${`rls-b-${tenantB.slice(0, 8)}`}, 'RLS B')
    `;
    await admin`
      insert into branches (id, tenant_id, slug, name)
      values (${branchA}, ${tenantA}, 'rls-branch', 'A'),
             (${branchB}, ${tenantB}, 'rls-branch', 'B')
    `;
    await admin`
      insert into memberships (tenant_id, user_id, role, active)
      values (${tenantA}, ${userA}, 'owner', true),
             (${tenantA}, ${userC}, 'operator', true),
             (${tenantB}, ${userB}, 'owner', true)
    `;
    productA = (
      await admin`
        insert into products (tenant_id, sku, name)
        values (${tenantA}, 'rls-a-sku', 'A product') returning id
      `
    )[0]!.id;
    productB = (
      await admin`
        insert into products (tenant_id, sku, name)
        values (${tenantB}, 'rls-b-sku', 'B product') returning id
      `
    )[0]!.id;
  });

  afterAll(async () => {
    if (admin) {
      await admin`alter table audit_log disable trigger audit_log_no_delete`.catch(() => undefined);
      await admin`delete from audit_log where tenant_id in (${tenantA}, ${tenantB})`.catch(
        () => undefined,
      );
      await admin`alter table audit_log enable trigger audit_log_no_delete`.catch(() => undefined);
      await admin`alter table inventory_movements disable trigger inventory_movements_immutable`.catch(
        () => undefined,
      );
      await admin`delete from inventory_movements where tenant_id in (${tenantA}, ${tenantB})`.catch(
        () => undefined,
      );
      await admin`alter table inventory_movements enable trigger inventory_movements_immutable`.catch(
        () => undefined,
      );
      await admin`delete from platform_audit_log where actor_user_id in (${userA}, ${userB})`.catch(
        () => undefined,
      );
      await admin`delete from tenant_settings where tenant_id in (${tenantA}, ${tenantB})`.catch(
        () => undefined,
      );
      await admin`delete from sessions where user_id in (${userA}, ${userB}, ${userC})`.catch(
        () => undefined,
      );
      await admin`delete from memberships where tenant_id in (${tenantA}, ${tenantB})`.catch(
        () => undefined,
      );
      await admin`delete from branches where tenant_id in (${tenantA}, ${tenantB})`.catch(
        () => undefined,
      );
      await admin`delete from organizations where id in (${tenantA}, ${tenantB})`.catch(
        () => undefined,
      );
      await admin`delete from users where id in (${userA}, ${userB}, ${userC})`.catch(
        () => undefined,
      );
      await admin.end({ timeout: 5 }).catch(() => undefined);
    }
    if (appClient) await appClient.end({ timeout: 5 }).catch(() => undefined);
    if (appDb) await appDb.close().catch(() => undefined);
    if (authDb) await authDb.close().catch(() => undefined);
  });

  it('denies SELECT without app.tenant_id (FORCE RLS)', async () => {
    await appClient.unsafe('set role "platform_app"');
    const orgs = await appClient.unsafe('select id from organizations');
    expect(orgs.length).toBe(0);
    const branches = await appClient.unsafe('select id from branches');
    expect(branches.length).toBe(0);
    const memberships = await appClient.unsafe('select id from memberships');
    expect(memberships.length).toBe(0);
    const users = await appClient.unsafe('select id from users');
    expect(users.length).toBe(0);
    await appClient.unsafe('reset role').catch(() => undefined);
  });

  it('scopes the global users table to the tenant and to the signed-in user (R-02)', async () => {
    await withTenantTransaction(
      appDb,
      { tenantId: tenantA, requestId: 'users-a', userId: userA },
      async (tx) => {
        const rows = await tx.execute<{ id: string }>(sql`select id from users order by email`);
        expect(rows.map((row) => row.id)).toEqual([userA, userC]);
        const otherTenant = await tx.execute<{ id: string }>(
          sql`select id from users where id = ${userB}::uuid`,
        );
        expect(otherTenant).toEqual([]);
        const members = await tx.execute<{ id: string }>(sql`select id from tenant_users`);
        expect(members).toHaveLength(2);
      },
    );

    await withTenantTransaction(
      appDb,
      { tenantId: tenantB, requestId: 'users-b', userId: userB },
      async (tx) => {
        const rows = await tx.execute<{ id: string }>(sql`select id from users`);
        expect(rows.map((row) => row.id)).toEqual([userB]);
      },
    );

    // A tenant user keeps visibility of their own identity even when the host
    // points at an organization they do not belong to.
    await withTenantTransaction(
      appDb,
      { tenantId: tenantB, requestId: 'users-self', userId: userA },
      async (tx) => {
        const rows = await tx.execute<{ id: string }>(sql`select id from users order by id`);
        expect(rows.map((row) => row.id)).toEqual([userA]);
      },
    );

    // The credential path still needs the global identity table.
    await withAuthTransaction(authDb, { userId: userA, requestId: 'users-auth' }, async (tx) => {
      const rows = await tx.execute<{ id: string }>(
        sql`select id from users where id in (${userA}::uuid, ${userB}::uuid, ${userC}::uuid)`,
      );
      expect(rows).toHaveLength(3);
    });
  });

  it('isolates tenant settings by tenant_id', async () => {
    await withTenantTransaction(
      appDb,
      { tenantId: tenantA, requestId: 'settings-a', userId: userA },
      async (tx) => {
        await tx.execute(sql`
          insert into tenant_settings (tenant_id, locale, timezone, display_name, updated_by)
          values (${tenantA}::uuid, 'es', 'Europe/Madrid', 'A settings', ${userA}::uuid)
        `);
        const rows = await tx.execute<{ locale: string; display_name: string }>(
          sql`select locale, display_name from tenant_settings`,
        );
        expect(rows).toEqual([{ locale: 'es', display_name: 'A settings' }]);
      },
    );

    await withTenantTransaction(
      appDb,
      { tenantId: tenantB, requestId: 'settings-b', userId: userB },
      async (tx) => {
        const rows = await tx.execute<{ tenant_id: string }>(
          sql`select tenant_id from tenant_settings`,
        );
        expect(rows).toEqual([]);
      },
    );

    await tenantFailure({ tenantId: tenantA, requestId: 'settings-forge' }, '42501', (tx) =>
      tx.execute(sql`
        insert into tenant_settings (tenant_id, locale)
        values (${tenantB}::uuid, 'en')
      `),
    );
  });

  it('enables and forces RLS with a WITH CHECK policy on every tenant table', async () => {
    const tables = await admin.unsafe<{ relname: string }[]>(
      'select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace ' +
        'join pg_attribute a on a.attrelid = c.oid and a.attname = ' +
        "'tenant_id' and not a.attisdropped " +
        "where n.nspname = 'public' and c.relkind = 'r'",
    );
    expect(tables.length).toBeGreaterThan(10);
    const rls = await admin.unsafe<
      { relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[]
    >(
      'select c.relname, c.relrowsecurity, c.relforcerowsecurity from pg_class c ' +
        "join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'",
    );
    const byName = new Map(rls.map((row) => [row.relname, row]));
    const policies = await admin.unsafe<{ tablename: string; with_check: string | null }[]>(
      "select tablename, with_check from pg_policies where schemaname = 'public'",
    );
    const withCheck = new Set(
      policies.filter((policy) => policy.with_check !== null).map((policy) => policy.tablename),
    );
    const broken = tables
      .map((row) => row.relname)
      .filter((table) => {
        const row = byName.get(table);
        return !row?.relrowsecurity || !row?.relforcerowsecurity || !withCheck.has(table);
      });
    expect(broken).toEqual([]);
  });

  it('enforces RLS WITH CHECK on INSERT mismatched tenant via platform_app', async () => {
    await withTenantTransaction(
      appDb,
      { tenantId: tenantA, requestId: 'rls-check' },
      async (tx) => {
        const ok = await tx.execute<{ id: string }>(
          sql`insert into branches (tenant_id, slug, name) values (${tenantA}::uuid, 'ok-branch', 'Ok') returning id`,
        );
        expect(ok.length).toBe(1);
        await tx.execute(sql`delete from branches where id = ${ok[0]!.id}::uuid`);
      },
    );

    await tenantFailure({ tenantId: tenantA, requestId: 'rls-check-fail' }, '42501', (tx) =>
      tx.execute(
        sql`insert into branches (tenant_id, slug, name) values (${tenantB}::uuid, 'evil', 'Evil')`,
      ),
    );
  });

  it('denies a stale/garbage app.tenant_id instead of raising 22P02', async () => {
    await withTenantTransaction(appDb, { tenantId: tenantA, requestId: 'garbage' }, async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', 'not-a-uuid', true)`);
      const rows = await tx.execute<{ id: string }>(sql`select id from branches`);
      expect(rows).toEqual([]);
      const orgs = await tx.execute<{ id: string }>(sql`select id from organizations`);
      expect(orgs).toEqual([]);
    });
  });

  it('binds membership listing to app.user_id and removes the argument-taking helper (R-04)', async () => {
    await withTenantTransaction(
      appDb,
      { tenantId: tenantA, requestId: 'memberships', userId: userB },
      async (tx) => {
        const rows = await tx.execute<{ tenant_id: string; user_id: string }>(
          sql`select tenant_id, user_id from platform_list_my_memberships()`,
        );
        expect(rows).toEqual([{ tenant_id: tenantB, user_id: userB }]);
      },
    );

    let legacy: unknown;
    try {
      await withTenantTransaction(
        appDb,
        { tenantId: tenantA, requestId: 'memberships-legacy' },
        (tx) => tx.execute(sql`select * from platform_list_memberships_for_user(${userA}::uuid)`),
      );
    } catch (caught) {
      legacy = caught;
    }
    expect(sqlState(legacy)).toBe('42883');

    await withTenantTransaction(
      appDb,
      { tenantId: tenantA, requestId: 'memberships-a', userId: userA },
      async (tx) => {
        const rows = await tx.execute<{ tenant_id: string }>(
          sql`select tenant_id from platform_list_my_memberships()`,
        );
        expect(rows).toEqual([{ tenant_id: tenantA }]);
      },
    );

    // The helper is SECURITY INVOKER: the credential role needs its own RLS
    // policy instead of relying on the migration owner bypassing FORCE RLS.
    await withAuthTransaction(
      authDb,
      { userId: userA, requestId: 'memberships-auth' },
      async (tx) => {
        const rows = await tx.execute<{ tenant_id: string; user_id: string }>(
          sql`select tenant_id, user_id from platform_list_my_memberships()`,
        );
        expect(rows).toEqual([{ tenant_id: tenantA, user_id: userA }]);
      },
    );
  });

  it('keeps session credentials user-bound and invisible to other tenants', async () => {
    const tokenHash = 'rls-test-' + crypto.randomUUID();
    await withAuthTransaction(
      authDb,
      { userId: userA, tenantId: tenantA, requestId: 'session-create' },
      async (tx) => {
        await tx.execute(sql`
          insert into sessions (token_hash, user_id, expires_at, selected_tenant_id)
          values (${tokenHash}, ${userA}::uuid, now() + interval '1 hour', ${tenantA}::uuid)
        `);
      },
    );

    await withTenantTransaction(
      appDb,
      { tenantId: tenantA, requestId: 'session-other-user', userId: userB },
      async (tx) => {
        const rows = await tx.execute<{ token_hash: string }>(
          sql`select token_hash from sessions where token_hash = ${tokenHash}`,
        );
        expect(rows).toEqual([]);
        const deleted = await tx.execute<{ token_hash: string }>(
          sql`delete from sessions where token_hash = ${tokenHash} returning token_hash`,
        );
        expect(deleted).toEqual([]);
      },
    );

    await withTenantTransaction(
      appDb,
      { tenantId: tenantA, requestId: 'session-owner', userId: userA },
      async (tx) => {
        const rows = await tx.execute<{ token_hash: string }>(
          sql`select token_hash from sessions where token_hash = ${tokenHash}`,
        );
        expect(rows).toHaveLength(1);
      },
    );
  });

  it('does not expose or accept global audit rows from a tenant context', async () => {
    await admin`
      insert into platform_audit_log (actor_user_id, action, request_id, result)
      values (${userA}::uuid, 'auth.login_failed', 'global-audit', 'failure')
    `;

    await withTenantTransaction(appDb, { tenantId: tenantA, requestId: 'audit' }, async (tx) => {
      const rows = await tx.execute<{ count: string }>(sql`
        select count(*)::text as count from audit_log where tenant_id is null
      `);
      expect(Number(rows[0]?.count ?? '0')).toBe(0);
    });

    await tenantFailure({ tenantId: tenantA, requestId: 'audit-null' }, '42501', (tx) =>
      tx.execute(sql`
        insert into audit_log (tenant_id, actor_user_id, action, request_id)
        values (null, ${userA}::uuid, 'auth.login_failed', 'forged')
      `),
    );
  });

  it('rejects audit rows attributed to somebody else', async () => {
    await tenantFailure(
      { tenantId: tenantA, requestId: 'audit-forge-2', userId: userA },
      '42501',
      (tx) =>
        tx.execute(sql`
          insert into audit_log (tenant_id, actor_user_id, action, request_id)
          values (${tenantA}::uuid, ${userB}::uuid, 'branch.updated', 'forged')
        `),
    );
  });

  it('rejects cross-tenant child rows through the composite foreign key', async () => {
    await tenantFailure({ tenantId: tenantA, requestId: 'fk-branch' }, '23503', (tx) =>
      tx.execute(sql`
        insert into stock_per_branch (tenant_id, branch_id, product_id, available)
        values (${tenantA}::uuid, ${branchB}::uuid, ${productA}::uuid, 1)
      `),
    );
    await tenantFailure({ tenantId: tenantA, requestId: 'fk-product' }, '23503', (tx) =>
      tx.execute(sql`
        insert into stock_per_branch (tenant_id, branch_id, product_id, available)
        values (${tenantA}::uuid, ${branchA}::uuid, ${productB}::uuid, 1)
      `),
    );
  });

  it('makes the inventory ledger append-only', async () => {
    await withTenantTransaction(appDb, { tenantId: tenantA, requestId: 'movement' }, async (tx) => {
      await tx.execute(sql`
        insert into inventory_movements (tenant_id, branch_id, product_id, delta, reason, correlation_id)
        values (${tenantA}::uuid, ${branchA}::uuid, ${productA}::uuid, 1, 'adjust', ${'adj-' + crypto.randomUUID()})
      `);
    });

    await tenantFailure({ tenantId: tenantA, requestId: 'movement-update' }, '42501', (tx) =>
      tx.execute(sql`
        update inventory_movements set delta = 0
        where tenant_id = ${tenantA}::uuid and reason = 'adjust'
      `),
    );

    let triggerError: unknown;
    try {
      await admin`update inventory_movements set delta = 0 where tenant_id = ${tenantA}::uuid`;
    } catch (caught) {
      triggerError = caught;
    }
    expect(sqlState(triggerError)).toBe('45000');
  });

  it('removes BYPASSRLS from the worker role and denies tenant tables', async () => {
    const roles = await admin.unsafe<{ rolbypassrls: boolean; rolsuper: boolean }[]>(
      "select rolbypassrls, rolsuper from pg_roles where rolname = 'platform_worker'",
    );
    expect(roles[0]?.rolbypassrls).toBe(false);
    expect(roles[0]?.rolsuper).toBe(false);

    const worker = postgres(connectionString!, { max: 1, prepare: false });
    try {
      await worker.unsafe('set role "platform_worker"');
      let error: unknown;
      try {
        await worker.unsafe('select count(*) from orders');
      } catch (caught) {
        error = caught;
      }
      expect(sqlState(error)).toBe('42501');
      const outbox = await worker.unsafe('select count(*) from outbox_events');
      expect(outbox).toHaveLength(1);

      const inserted = await worker`
        insert into outbox_events (tenant_id, aggregate_type, aggregate_id, event_type, payload)
        values (${tenantA}::uuid, 'generic', ${branchA}::uuid, 'worker.grant', '{}'::jsonb)
        returning id
      `;
      expect(inserted).toHaveLength(1);
      const updated = await worker`
        update outbox_events
        set status = 'claimed', attempts = attempts + 1, updated_at = now()
        where id = ${inserted[0]!.id}::uuid
        returning id
      `;
      expect(updated).toHaveLength(1);

      let deleteError: unknown;
      try {
        await worker`delete from outbox_events where id = ${inserted[0]!.id}::uuid`;
      } catch (caught) {
        deleteError = caught;
      }
      expect(sqlState(deleteError)).toBe('42501');
    } finally {
      await worker.unsafe('reset role').catch(() => undefined);
      await worker.end({ timeout: 5 });
    }
  });

  it('keeps global audit writable by auth and readable only by the auditor', async () => {
    const auditId = crypto.randomUUID();
    await withAuthTransaction(
      authDb,
      { userId: userA, tenantId: tenantA, requestId: 'global-audit-write' },
      async (tx) => {
        await tx.execute(sql`
          insert into platform_audit_log (id, actor_user_id, action, request_id, result)
          values (${auditId}::uuid, ${userA}::uuid, 'auth.login', 'global-audit-write', 'success')
        `);
      },
    );

    const auditor = postgres(connectionString!, { max: 1, prepare: false });
    try {
      await auditor.unsafe('set role "platform_auditor"');
      const rows = await auditor.unsafe<{ id: string }[]>(
        `select id from platform_audit_log where id = '${auditId}'::uuid`,
      );
      expect(rows).toHaveLength(1);
    } finally {
      await auditor.unsafe('reset role').catch(() => undefined);
      await auditor.end({ timeout: 5 });
    }

    await tenantFailure({ tenantId: tenantA, requestId: 'global-audit-read' }, '42501', (tx) =>
      tx.execute(sql`select id from platform_audit_log limit 1`),
    );
  });

  it('rejects privileged roles and confirms the worker has only its dispatcher grants', async () => {
    await expect(assertRoleIsUnprivileged(admin, 'platform_app')).resolves.toBeUndefined();
    await expect(assertRoleIsUnprivileged(admin, 'platform')).rejects.toThrow(
      'database_role_bypasses_rls',
    );

    const privileges = await admin.unsafe<
      {
        delete_outbox: boolean;
        update_status: boolean;
        select_orders: boolean;
        delete_dlq: boolean;
      }[]
    >(
      "select has_table_privilege('platform_worker', 'outbox_events', 'DELETE') as delete_outbox, " +
        "has_column_privilege('platform_worker', 'outbox_events', 'status', 'UPDATE') as update_status, " +
        "has_table_privilege('platform_worker', 'orders', 'SELECT') as select_orders, " +
        "has_table_privilege('platform_worker', 'dlq_jobs', 'DELETE') as delete_dlq",
    );
    expect(privileges[0]).toEqual({
      delete_outbox: false,
      update_status: true,
      select_orders: false,
      delete_dlq: false,
    });
  });

  it('serves tenant members through tenant_users and denies global user updates', async () => {
    const privileges = await admin.unsafe<
      { select_email: boolean; update_email: boolean; table_update: boolean }[]
    >(
      "select has_column_privilege('platform_app', 'users', 'email', 'SELECT') as select_email, " +
        "has_column_privilege('platform_app', 'users', 'email', 'UPDATE') as update_email, " +
        "has_table_privilege('platform_app', 'users', 'UPDATE') as table_update",
    );
    expect(privileges[0]).toEqual({
      select_email: true,
      update_email: false,
      table_update: false,
    });

    await withTenantTransaction(
      appDb,
      { tenantId: tenantA, requestId: 'tenant-users', userId: userA },
      async (tx) => {
        const rows = await tx.execute<{ id: string; email: string; membership_id: string }>(
          sql`select id, email, membership_id from tenant_users order by id`,
        );
        expect(rows.map((row) => row.id).sort()).toEqual([userA, userC].sort());
      },
    );

    await tenantFailure(
      { tenantId: tenantA, requestId: 'users-update', userId: userA },
      '42501',
      (tx) => tx.execute(sql`update users set display_name = 'forged' where id = ${userB}::uuid`),
    );
  });

  it('forces RLS even for table owner via FORCE (admin cannot bypass as platform_app)', async () => {
    const rows = await admin.unsafe<{ relrowsecurity: boolean; relforcerowsecurity: boolean }[]>(
      'select c.relrowsecurity, c.relforcerowsecurity from pg_class c ' +
        "join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'organizations'",
    );
    expect(rows[0]?.relrowsecurity).toBe(true);
    expect(rows[0]?.relforcerowsecurity).toBe(true);
    await withTenantTransaction(
      appDb,
      { tenantId: tenantA, requestId: 'force-check' },
      async (tx) => {
        const bOrg = await tx.execute(sql`select id from organizations where id = ${tenantB}`);
        expect(bOrg.length).toBe(0);
      },
    );
  });
});
