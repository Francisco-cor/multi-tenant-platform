import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const runIntegration = process.env.RUN_DB_INTEGRATION === '1' && Boolean(process.env.DATABASE_URL);
const suite = runIntegration ? describe : describe.skip;

suite('security invariants (RLS, policies and role grants)', () => {
  let admin: ReturnType<typeof postgres>;

  beforeAll(() => {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL required');
    admin = postgres(connectionString, { max: 1, prepare: false });
  });

  afterAll(async () => {
    await admin.end({ timeout: 5 });
  });

  it('forces RLS on every table that carries tenant_id', async () => {
    const rows = await admin<{ relname: string }[]>`
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind = 'r'
        and exists (
          select 1 from information_schema.columns col
          where col.table_schema = 'public'
            and col.table_name = c.relname
            and col.column_name = 'tenant_id'
        )
        and (not c.relrowsecurity or not c.relforcerowsecurity)
      order by c.relname
    `;
    expect(rows.map((row) => row.relname)).toEqual([]);
  });

  it('every INSERT/UPDATE/ALL policy has a WITH CHECK expression', async () => {
    const rows = await admin<{ tablename: string; policyname: string }[]>`
      select tablename, policyname
      from pg_policies
      where schemaname = 'public'
        and cmd in ('INSERT', 'UPDATE', 'ALL')
        and with_check is null
      order by tablename, policyname
    `;
    expect(rows).toEqual([]);
  });

  it('no application role is superuser or bypasses RLS', async () => {
    const rows = await admin<{ rolname: string }[]>`
      select rolname
      from pg_roles
      where rolname like 'platform!_%' escape '!'
        and (rolsuper or rolbypassrls)
      order by rolname
    `;
    expect(rows.map((row) => row.rolname)).toEqual([]);
  });

  it('the worker role is NOINHERIT', async () => {
    const rows = await admin<{ rolinherit: boolean }[]>`
      select rolinherit from pg_roles where rolname = 'platform_worker'
    `;
    expect(rows[0]?.rolinherit).toBe(false);
  });

  it('platform_auth cannot delete organizations or memberships', async () => {
    const rows = await admin<{ org_delete: boolean; member_delete: boolean }[]>`
      select
        has_table_privilege('platform_auth', 'organizations', 'DELETE') as org_delete,
        has_table_privilege('platform_auth', 'memberships', 'DELETE') as member_delete
    `;
    expect(rows[0]?.org_delete).toBe(false);
    expect(rows[0]?.member_delete).toBe(false);
  });

  it('forces RLS on the global users table with role-scoped policies', async () => {
    const table = await admin<{ relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      select c.relrowsecurity, c.relforcerowsecurity
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'users'
    `;
    expect(table[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });

    const policies = await admin<{ policyname: string; cmd: string; roles: string[] }[]>`
      select policyname, cmd, roles::text[] as roles
      from pg_policies
      where schemaname = 'public' and tablename = 'users'
      order by policyname
    `;
    expect(policies).toEqual([
      { policyname: 'users_auditor_read', cmd: 'SELECT', roles: ['platform_auditor'] },
      { policyname: 'users_auth_all', cmd: 'ALL', roles: ['platform_auth'] },
      { policyname: 'users_tenant_read', cmd: 'SELECT', roles: ['platform_app'] },
    ]);
  });

  it('SECURITY DEFINER functions pin an explicit pg_catalog search_path', async () => {
    const rows = await admin<{ proname: string }[]>`
      select p.proname
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.prosecdef
        and not exists (
          select 1 from unnest(coalesce(p.proconfig, array[]::text[])) cfg
          where cfg like 'search_path=pg_catalog%'
        )
      order by p.proname
    `;
    expect(rows.map((row) => row.proname)).toEqual([]);
  });

  it('does not grant EXECUTE on SECURITY DEFINER functions to PUBLIC', async () => {
    const rows = await admin<{ signature: string }[]>`
      select p.oid::regprocedure::text as signature
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.prosecdef
        and exists (
          select 1
          from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
          where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
        )
      order by signature
    `;
    expect(rows.map((row) => row.signature)).toEqual([]);
  });
});
