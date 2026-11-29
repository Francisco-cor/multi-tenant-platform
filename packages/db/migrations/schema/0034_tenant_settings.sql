-- 0034: per-tenant product settings (locale, timezone and branding).
--
-- One row per organization. Missing row = platform defaults, so the migration
-- is expand-only and an organization does not need a backfill. RLS FORCE and
-- the same tenant GUC as the rest of the domain tables keep the row isolated;
-- only platform_app (the tenant request role) can read and write it.

create table if not exists tenant_settings (
  tenant_id uuid primary key references organizations(id) on delete cascade,
  locale text not null default 'en'
    check (locale ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  timezone text not null default 'UTC'
    check (length(timezone) between 1 and 64),
  display_name text
    check (display_name is null or length(display_name) between 1 and 120),
  primary_color text
    check (primary_color is null or primary_color ~ '^#[0-9a-fA-F]{6}$'),
  logo_url text
    check (
      logo_url is null
      or (length(logo_url) <= 2048 and logo_url ~* '^https?://')
    ),
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table tenant_settings enable row level security;
alter table tenant_settings force row level security;

drop policy if exists tenant_settings_tenant_isolation on tenant_settings;
create policy tenant_settings_tenant_isolation on tenant_settings
  using (tenant_id = app_tenant_id())
  with check (tenant_id = app_tenant_id());

grant select, insert, update on tenant_settings to platform_app;

drop trigger if exists tenant_settings_updated_at on tenant_settings;
create trigger tenant_settings_updated_at before update on tenant_settings
  for each row execute function platform_touch_updated_at();

comment on table tenant_settings is
  'Per-tenant locale, timezone and branding. Missing row means platform defaults; only platform_app can read/write under app_tenant_id.';
