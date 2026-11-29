-- Link inventory reservations to the order that owns them.
--
-- Expand-only: the column already existed but was never populated. New code
-- writes it during checkout; old code keeps working because the FK is added
-- NOT VALID and the index is partial (only linked rows are indexed).

alter table inventory_reservations
  add constraint inventory_reservations_order_fk
  foreign key (order_id) references orders(id) on delete set null not valid;

create index if not exists inventory_reservations_tenant_order_idx
  on inventory_reservations (tenant_id, order_id)
  where order_id is not null;

comment on column inventory_reservations.order_id is
  'Order that consumed/linked this reservation. NULL until checkout links it; expiry still releases active unlinked holds.';
