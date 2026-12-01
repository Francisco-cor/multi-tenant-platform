-- B-03 + B-13: repair the reservation -> order FK and any tenant FK left
-- NOT VALID by the pre-repair indexes/0007.
--
-- The pre-B-03 schema/0031 adds the FK as a single-column
-- inventory_reservations(order_id) -> orders(id) constraint. indexes/0007
-- owns the composite (tenant_id, order_id) -> orders(tenant_id, id) FK under
-- the same name, but only adds it when the name is free, so a fresh install
-- kept the weak FK. On a database migrated before 0031 existed, applying
-- 0031 failed with 42710. 0031 and 0007 stay untouched here (applied history
-- is never rewritten); this file is the repair for both states.
--
-- Fresh install: schema/ runs before indexes/, so this file runs right after
-- 0031 while orders(tenant_id, id) is not unique yet. It drops the weak FK;
-- indexes/0007 then creates the unique target and adds the composite FK
-- because the name is free.
--
-- Upgrade: 0031/0007 are already recorded and skipped, so this file sees the
-- weak FK with the unique target present. It drops the weak FK, adds the
-- composite FK NOT VALID and validates it. The migration is transactional:
-- a validation failure aborts the deploy and restores the previous state
-- instead of leaving a NOT VALID constraint behind. Violating rows are
-- reported, never deleted.
--
-- B-13: 0007 used to downgrade a failed VALIDATE CONSTRAINT to a warning, so
-- a live database can carry a NOT VALID tenant FK. Validate every constraint
-- it owns that is still NOT VALID; a failure aborts the deploy.

do $$
declare
  current_definition text;
  target_ready boolean;
  offending_rows bigint;
  spec record;
begin
  if to_regclass('public.inventory_reservations') is null
     or to_regclass('public.orders') is null then
    return;
  end if;

  select pg_get_constraintdef(oid)
  into current_definition
  from pg_constraint
  where conrelid = 'inventory_reservations'::regclass
    and conname = 'inventory_reservations_order_fk'
    and contype = 'f';

  if current_definition is not null
     and current_definition not like 'FOREIGN KEY (tenant_id, order_id)%' then
    alter table inventory_reservations
      drop constraint if exists inventory_reservations_order_fk;
    current_definition := null;
  end if;

  target_ready := exists (
    select 1
    from pg_constraint
    where conrelid = 'orders'::regclass
      and conname = 'orders_tenant_id_unique'
  ) or to_regclass('public.orders_tenant_id_uidx') is not null;

  if current_definition is null then
    if target_ready then
      execute format(
        'alter table %I add constraint %I foreign key (tenant_id, order_id) '
          || 'references orders (tenant_id, id) on delete set null (order_id) not valid',
        'inventory_reservations', 'inventory_reservations_order_fk'
      );
    else
      -- Fresh database: indexes/0007 creates the unique target and adds the
      -- composite FK right after this file.
      raise notice 'inventory_reservations_order_fk: weak FK dropped, composite FK deferred to indexes/0007';
    end if;
  end if;

  if exists (
    select 1
    from pg_constraint
    where conrelid = 'inventory_reservations'::regclass
      and conname = 'inventory_reservations_order_fk'
      and not convalidated
  ) then
    begin
      alter table inventory_reservations
        validate constraint inventory_reservations_order_fk;
    exception when foreign_key_violation then
      select count(*)
      into offending_rows
      from inventory_reservations r
      where r.order_id is not null
        and not exists (
          select 1
          from orders o
          where o.id = r.order_id
            and o.tenant_id = r.tenant_id
        );
      raise exception 'inventory_reservations_order_fk cannot validate: % row(s) reference an order in another tenant', offending_rows
        using errcode = '23503',
              hint = 'Reconcile those reservations before deploying; the migration never deletes them.';
    end;
  end if;

  -- Every other constraint 0007 adds or rebuilds. A missing one is added by
  -- 0007 on a fresh install; a NOT VALID one is a legacy warning that must be
  -- resolved before the deploy can be called successful.
  for spec in
    select * from (values
      ('stock_per_branch', 'stock_per_branch_branch_fk'),
      ('stock_per_branch', 'stock_per_branch_product_fk'),
      ('inventory_reservations', 'inventory_reservations_branch_fk'),
      ('inventory_reservations', 'inventory_reservations_product_fk'),
      ('inventory_movements', 'inventory_movements_branch_fk'),
      ('inventory_movements', 'inventory_movements_product_fk'),
      ('orders', 'orders_branch_fk'),
      ('payment_attempts', 'payment_attempts_order_fk'),
      ('webhook_deliveries', 'webhook_deliveries_endpoint_fk'),
      ('order_idempotency', 'order_idempotency_order_fk'),
      ('order_idempotency', 'order_idempotency_attempt_fk'),
      ('orders', 'orders_tenant_id_fkey'),
      ('payment_attempts', 'payment_attempts_tenant_id_fkey'),
      ('inventory_movements', 'inventory_movements_tenant_id_fkey')
    ) as v(tbl, conname)
  loop
    if exists (
      select 1
      from pg_constraint
      where conrelid = spec.tbl::regclass
        and conname = spec.conname
        and not convalidated
    ) then
      execute format('alter table %I validate constraint %I', spec.tbl, spec.conname);
    end if;
  end loop;
end
$$;
