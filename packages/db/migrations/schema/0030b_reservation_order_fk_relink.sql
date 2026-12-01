-- B-03 ordering shim: schema/0031 is unguarded.
--
-- 0031 was added on 2026-11-28, indexes/0007 on 2026-11-13. A database
-- migrated in between applied 0007 (which owns the composite FK
-- inventory_reservations_order_fk) but not 0031; upgrading it now runs 0031's
-- unguarded add and fails with 42710. A repair sorted after 0031 cannot fix
-- that, because 0031 is the statement that fails. This file sorts strictly
-- between schema/0030 and schema/0031: when 0031 is still pending it drops
-- whatever constraint already owns that name, so 0031's add cannot collide.
--
-- When 0031 is already recorded it will not run again, so there is no
-- collision to avoid. In that case this file is a no-op and leaves the
-- existing FK in place: schema/0036 replaces and validates it in its own
-- transaction, and if 0036 has to abort on legacy cross-tenant rows the old
-- constraint is still there. 0036 is the file that installs the strict
-- composite FK; this shim never adds one.
--
-- On a fresh database, or one that never had the FK, this is a no-op.

do $$
begin
  if exists (
    select 1
    from schema_migrations
    where id in (
      'schema/0031_order_reservation_link.sql',
      '0031_order_reservation_link.sql'
    )
  ) then
    return;
  end if;

  alter table if exists inventory_reservations
    drop constraint if exists inventory_reservations_order_fk;
end
$$;
