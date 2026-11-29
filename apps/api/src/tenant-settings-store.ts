import { createDatabase, withTenantTransaction, sql } from '@platform/db';
import type { DatabaseHandle, TenantRepositoryContext } from '@platform/db';

export interface TenantSettingsValues {
  locale: string;
  timezone: string;
  displayName: string | null;
  primaryColor: string | null;
  logoUrl: string | null;
}

export interface TenantSettingsRecord extends TenantSettingsValues {
  tenantId: string;
  updatedAt: string | null;
  updatedBy: string | null;
}

const PLATFORM_DEFAULTS: TenantSettingsValues = {
  locale: 'en',
  timezone: 'UTC',
  displayName: null,
  primaryColor: null,
  logoUrl: null,
};

export function defaultTenantSettings(tenantId: string): TenantSettingsRecord {
  return { tenantId, ...PLATFORM_DEFAULTS, updatedAt: null, updatedBy: null };
}

export interface TenantSettingsStore {
  get(context: TenantRepositoryContext): Promise<TenantSettingsRecord>;
  put(
    context: TenantRepositoryContext,
    values: TenantSettingsValues,
    updatedBy: string | undefined,
  ): Promise<TenantSettingsRecord>;
  close?(): Promise<void>;
}

interface TenantSettingsRow extends Record<string, unknown> {
  tenantId: string;
  locale: string;
  timezone: string;
  displayName: string | null;
  primaryColor: string | null;
  logoUrl: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

function mapRow(row: TenantSettingsRow): TenantSettingsRecord {
  return {
    tenantId: row.tenantId,
    locale: row.locale,
    timezone: row.timezone,
    displayName: row.displayName,
    primaryColor: row.primaryColor,
    logoUrl: row.logoUrl,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
}

export class InMemoryTenantSettingsStore implements TenantSettingsStore {
  private readonly store = new Map<string, TenantSettingsRecord>();

  async get(context: TenantRepositoryContext): Promise<TenantSettingsRecord> {
    return this.store.get(context.tenantId) ?? defaultTenantSettings(context.tenantId);
  }

  async put(
    context: TenantRepositoryContext,
    values: TenantSettingsValues,
    updatedBy: string | undefined,
  ): Promise<TenantSettingsRecord> {
    const record: TenantSettingsRecord = {
      tenantId: context.tenantId,
      ...values,
      updatedAt: new Date().toISOString(),
      updatedBy: updatedBy ?? context.userId ?? null,
    };
    this.store.set(context.tenantId, record);
    return record;
  }
}

export class PersistentTenantSettingsStore implements TenantSettingsStore {
  private readonly db: DatabaseHandle;

  constructor(connectionStringOrHandle: string | DatabaseHandle, role: string = 'platform_app') {
    this.db =
      typeof connectionStringOrHandle === 'string'
        ? createDatabase(connectionStringOrHandle, { role })
        : connectionStringOrHandle;
    if (!this.db.role) throw new Error('database_role_required');
  }

  static fromConnectionString(
    connectionString: string,
    role = 'platform_app',
  ): PersistentTenantSettingsStore {
    return new PersistentTenantSettingsStore(connectionString, role);
  }

  async close(): Promise<void> {
    await this.db.close();
  }

  async get(context: TenantRepositoryContext): Promise<TenantSettingsRecord> {
    const rows = await withTenantTransaction(this.db, context, async (tx) =>
      tx.execute<TenantSettingsRow>(sql`
        select
          tenant_id as "tenantId",
          locale,
          timezone,
          display_name as "displayName",
          primary_color as "primaryColor",
          logo_url as "logoUrl",
          updated_at::text as "updatedAt",
          updated_by as "updatedBy"
        from tenant_settings
        where tenant_id = ${context.tenantId}::uuid
        limit 1
      `),
    );
    return rows[0] ? mapRow(rows[0]) : defaultTenantSettings(context.tenantId);
  }

  async put(
    context: TenantRepositoryContext,
    values: TenantSettingsValues,
    updatedBy: string | undefined,
  ): Promise<TenantSettingsRecord> {
    const rows = await withTenantTransaction(this.db, context, async (tx) =>
      tx.execute<TenantSettingsRow>(sql`
        insert into tenant_settings (
          tenant_id, locale, timezone, display_name, primary_color, logo_url, updated_by
        )
        values (
          ${context.tenantId}::uuid,
          ${values.locale},
          ${values.timezone},
          ${values.displayName},
          ${values.primaryColor},
          ${values.logoUrl},
          ${updatedBy ?? context.userId ?? null}::uuid
        )
        on conflict (tenant_id) do update set
          locale = excluded.locale,
          timezone = excluded.timezone,
          display_name = excluded.display_name,
          primary_color = excluded.primary_color,
          logo_url = excluded.logo_url,
          updated_by = excluded.updated_by,
          updated_at = now()
        returning
          tenant_id as "tenantId",
          locale,
          timezone,
          display_name as "displayName",
          primary_color as "primaryColor",
          logo_url as "logoUrl",
          updated_at::text as "updatedAt",
          updated_by as "updatedBy"
      `),
    );
    const row = rows[0];
    if (!row) throw new Error('tenant_settings_update_failed');
    return mapRow(row);
  }
}
