-- 0035: tenant discovery helper for the per-tenant maintenance sweeps.
--
-- 0025 revoked every tenant table from platform_worker on purpose, but the
-- reservation-expiry, payment-reconciliation and file-GC jobs still ran one
-- global query on that role, so they failed with 42501 and no maintenance
-- work happened (B-01). The jobs now ask this helper for the tenants with
-- work and then run each tenant's unit as platform_app inside a tenant
-- transaction, so RLS and app.tenant_id apply to every row they touch.
--
-- SECURITY DEFINER is required because platform_worker has no SELECT on
-- inventory_reservations, payment_attempts or files. The helper returns
-- tenant ids only, never row data; EXECUTE is granted to platform_worker
-- alone and the task name is an allowlist, so it cannot become a generic
-- cross-tenant reader.

create or replace function platform_due_tenants(p_task text)
returns setof uuid
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  case p_task
    when 'expire_reservations' then
      -- Same predicate as the per-tenant unit: paid orders are excluded
      -- because releasing their stock would oversell units already sold.
      return query
        select distinct r.tenant_id
        from public.inventory_reservations r
        left join public.orders o
          on o.id = r.order_id and o.tenant_id = r.tenant_id
        where r.status = 'active'
          and r.expires_at <= now()
          and (o.status is null or o.status <> 'paid');
    when 'reconcile_payments' then
      -- Conservative superset: a fresh attempt is not stale enough to
      -- reconcile yet, but listing its tenant keeps the pending/unknown
      -- gauge exact and lets the per-tenant unit apply the lease and
      -- staleness filters itself.
      return query
        select distinct a.tenant_id
        from public.payment_attempts a
        where a.status in ('pending', 'unknown');
    when 'gc_files' then
      return query
        select distinct f.tenant_id
        from public.files f
        where f.status = 'pending'
          and f.expires_at <= now();
    else
      raise exception 'unknown_maintenance_task: %', p_task
        using errcode = '22023';
  end case;
end;
$$;

revoke all on function platform_due_tenants(text) from public;
grant execute on function platform_due_tenants(text) to platform_worker;

comment on function platform_due_tenants(text) is
  'Tenant ids with work for a maintenance task (expire_reservations | reconcile_payments | gc_files). Read-only SECURITY DEFINER, EXECUTE only for platform_worker; per-tenant work still runs as platform_app.';
