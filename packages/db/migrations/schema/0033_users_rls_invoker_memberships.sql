-- 0033: row-level security for the global users table and an invoker
-- membership lookup.
--
-- Closes audit findings R-02 and R-04 from docs/audit/2026-11-28-deep-audit.md:
--   * users was a global table without RLS, so any tenant-context connection
--     could enumerate every identity on the platform.
--   * platform_list_my_memberships() was SECURITY DEFINER and only returned
--     rows when its owner was superuser/BYPASSRLS (FORCE RLS applies to the
--     table owner too).
--
-- Expand-only: enables policies, adds grants and replaces the membership helper
-- body. No table is rewritten and no tenant data is deleted. The two
-- organization lookup helpers are kept for rolling compatibility; new API code
-- resolves organizations through platform_auth and the next contract release
-- can drop them.

-- ---------------------------------------------------------------------------
-- R-02: users. platform_auth keeps the credential path, platform_app is scoped
-- to the signed-in user and active members of the current tenant, and
-- platform_auditor keeps read-only cross-tenant access.
-- ---------------------------------------------------------------------------
alter table users enable row level security;
alter table users force row level security;

drop policy if exists users_auth_all on users;
create policy users_auth_all on users
  for all to platform_auth
  using (true)
  with check (true);

drop policy if exists users_tenant_read on users;
create policy users_tenant_read on users
  for select to platform_app
  using (
    id = app_user_id()
    or (
      exists (
        select 1
        from memberships caller_membership
        where caller_membership.user_id = app_user_id()
          and caller_membership.tenant_id = app_tenant_id()
          and caller_membership.active = true
      )
      and id in (
        select m.user_id
        from memberships m
        where m.tenant_id = app_tenant_id()
          and m.active = true
      )
    )
  );

drop policy if exists users_auditor_read on users;
create policy users_auditor_read on users
  for select to platform_auditor
  using (true);

comment on table users is
  'Global identity table. FORCE RLS: platform_auth has full credential access, platform_app reads only itself or active same-tenant members, platform_auditor is read-only.';

-- ---------------------------------------------------------------------------
-- R-04: platform_app and platform_auth may read their own membership rows.
-- This is what makes the invoker helper work before an organization has been
-- selected and it is the only cross-tenant read the identity path needs.
-- ---------------------------------------------------------------------------
grant select (id, tenant_id, user_id, role, active) on memberships to platform_auth;

drop policy if exists memberships_self_read on memberships;
create policy memberships_self_read on memberships
  for select to platform_app, platform_auth
  using (user_id = app_user_id());

create or replace function platform_list_my_memberships()
returns table (id uuid, tenant_id uuid, user_id uuid, role text, active boolean)
language sql
stable
security invoker
set search_path = pg_catalog, public
as $$
  select m.id, m.tenant_id, m.user_id, m.role, m.active
  from public.memberships m
  where m.user_id = app_user_id()
    and m.active = true
$$;

revoke all on function platform_list_my_memberships() from public;
grant execute on function platform_list_my_memberships() to platform_app, platform_auth;

-- Dead code: no repository calls the argument-taking helper and 0024 revoked
-- it from every application role. Dropping it removes a definer entry point
-- that a future grant could make reachable again.
drop function if exists platform_list_memberships_for_user(uuid);

-- ---------------------------------------------------------------------------
-- Organization lookup for the credential path. The API now reads through
-- platform_auth; the SECURITY DEFINER helpers remain executable by
-- platform_app until the next contract release so a rolling deploy does not
-- break old pods. Their search_path is pinned to match the hardened helpers.
-- ---------------------------------------------------------------------------
grant select (id, slug, name, status) on organizations to platform_auth;

drop policy if exists organizations_auth_read on organizations;
create policy organizations_auth_read on organizations
  for select to platform_auth
  using (true);

alter function platform_resolve_organization_by_slug(text) set search_path = pg_catalog, public;
alter function platform_get_organization_by_id(uuid) set search_path = pg_catalog, public;

comment on function platform_resolve_organization_by_slug(text) is
  'DEPRECATED (0033): SECURITY DEFINER compatibility helper for rolling deploys. New code resolves organizations through platform_auth. Drop in the next contract release.';
comment on function platform_get_organization_by_id(uuid) is
  'DEPRECATED (0033): SECURITY DEFINER compatibility helper for rolling deploys. New code resolves organizations through platform_auth. Drop in the next contract release.';
