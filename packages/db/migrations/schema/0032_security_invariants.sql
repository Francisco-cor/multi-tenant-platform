-- 0032: tighten residual role grants found by the 2026-11-28 audit.
--
-- These are expand-only grant changes: no table is rewritten and no policy is
-- dropped. The historical 0026-0028 window is documented in the RLS ADR; this
-- migration closes the grants that are still wider than the intended model.

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'platform_worker') then
    alter role platform_worker noinherit;
  end if;
end
$$;

-- platform_auth is the credential/session path. Deleting tenant structure is
-- not part of authentication and belongs to an explicit platform-admin role.
revoke delete on organizations from platform_auth;
revoke delete on memberships from platform_auth;

-- The view is security_invoker and platform_auth has no SELECT on the
-- underlying memberships table with the current column grants; keeping the
-- grant only creates a misleading, non-functional surface.
revoke select on tenant_users from platform_auth;
