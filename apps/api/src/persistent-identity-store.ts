import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { sql } from '@platform/db';
import type { OidcIdentity } from '@platform/auth';
import {
  createDatabase,
  withAuthBootstrapTransaction,
  withAuthTransaction,
  withTenantTransaction,
  type DatabaseExecutor,
  type DatabaseHandle,
  type TenantRepositoryContext,
} from '@platform/db';
import type { MembershipStatus, OrganizationStatus, Role } from '@platform/domain';
import type {
  AcceptInvitationInput,
  AuditPage,
  AuditRecord,
  BranchRecord,
  CreateInvitationInput,
  CreateInvitationResult,
  CreateOrganizationInput,
  IdentityStore,
  InvitationRecord,
  MembershipPage,
  MembershipRecord,
  MembershipUserView,
  OrganizationRecord,
  SessionRecord,
  StoreTenantContext,
  UserRecord,
} from './identity-store.js';
import { decodePageCursor, encodePageCursor, pageCursorBoundary } from './pagination.js';

interface UserRow extends Record<string, unknown> {
  id: string;
  oidc_issuer: string;
  oidc_subject: string;
  email: string;
  display_name: string;
  active: boolean;
}

interface OrganizationRow extends Record<string, unknown> {
  id: string;
  slug: string;
  name: string;
  status: string;
}

interface MembershipRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  user_id: string;
  role: string;
  active: boolean;
}

interface BranchRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  slug: string;
  name: string;
  description?: string | null;
  active: boolean;
}

interface SessionRow extends Record<string, unknown> {
  token_hash: string;
  user_id: string;
  expires_at: Date | string;
  selected_tenant_id: string | null;
}

interface InvitationRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  email: string;
  role: string;
  token_hash: string;
  expires_at: Date | string;
  invited_by: string;
  accepted_at: Date | string | null;
}

interface AuditRow extends Record<string, unknown> {
  id: string;
  tenant_id: string | null;
  actor_user_id: string;
  action: AuditRecord['action'];
  resource_id: string | null;
  request_id: string;
  trace_id: string | null;
  ip: string | null;
  result: string | null;
  created_at: Date | string;
  metadata: Record<string, string>;
}

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const SESSION_ABSOLUTE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const INVITATION_TTL_MS = 48 * 60 * 60 * 1000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: string | undefined): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function timestampToMillis(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

function mapUser(row: UserRow): UserRecord {
  return {
    id: row.id,
    subject: row.oidc_subject,
    issuer: row.oidc_issuer,
    email: row.email,
    displayName: row.display_name,
    status: row.active ? 'active' : 'suspended',
    // The identity was verified by the IdP before the user row was created;
    // suspension is represented separately by `active`.
    emailVerified: true,
  };
}

function mapOrganization(row: OrganizationRow): OrganizationRecord {
  const status: OrganizationStatus =
    row.status === 'deleted' ? 'archived' : (row.status as OrganizationStatus);
  return { id: row.id, slug: row.slug, name: row.name, status };
}

function mapMembership(row: MembershipRow): MembershipRecord {
  const status: MembershipStatus = row.active ? 'active' : 'removed';
  return {
    id: row.id,
    userId: row.user_id,
    organizationId: row.tenant_id,
    role: row.role as Role,
    status,
  };
}

function mapBranch(row: BranchRow): BranchRecord {
  return {
    id: row.id,
    organizationId: row.tenant_id,
    slug: row.slug,
    name: row.name,
    ...(row.description !== undefined ? { description: row.description } : {}),
    status: row.active ? 'active' : 'archived',
  };
}

function mapSession(row: SessionRow): SessionRecord {
  return {
    tokenHash: row.token_hash,
    userId: row.user_id,
    expiresAt: timestampToMillis(row.expires_at),
    ...(row.selected_tenant_id ? { selectedTenantId: row.selected_tenant_id } : {}),
  };
}

function mapInvitation(row: InvitationRow): InvitationRecord {
  return {
    id: row.id,
    organizationId: row.tenant_id,
    email: row.email,
    role: row.role as Role,
    tokenHash: row.token_hash,
    expiresAt: timestampToMillis(row.expires_at),
    invitedBy: row.invited_by,
    ...(row.accepted_at ? { acceptedAt: timestampToMillis(row.accepted_at) } : {}),
  };
}

function mapAudit(row: AuditRow): AuditRecord {
  return {
    id: row.id,
    action: row.action,
    actorUserId: row.actor_user_id,
    ...(row.tenant_id ? { tenantId: row.tenant_id } : {}),
    ...(row.resource_id ? { resourceId: row.resource_id } : {}),
    requestId: row.request_id,
    ...(row.trace_id ? { traceId: row.trace_id } : {}),
    ...(row.ip ? { ip: row.ip } : {}),
    ...(row.result ? { result: row.result as AuditRecord['result'] } : {}),
    at: timestampToMillis(row.created_at),
    metadata: row.metadata,
  };
}

function toRepositoryContext(context: StoreTenantContext): TenantRepositoryContext {
  return context;
}

export class PersistentIdentityStore implements IdentityStore {
  public constructor(private readonly database: DatabaseHandle) {
    if (!database.role) throw new Error('database_role_required');
  }

  public static fromConnectionString(
    connectionString: string,
    role = 'platform_app',
  ): PersistentIdentityStore {
    return new PersistentIdentityStore(createDatabase(connectionString, { role }));
  }

  public close(): Promise<void> {
    return this.database.close();
  }

  private withAuth<T>(
    userId: string,
    callback: (transaction: DatabaseExecutor) => Promise<T>,
  ): Promise<T> {
    return withAuthTransaction(this.database, { userId, requestId: 'identity.auth' }, callback);
  }

  private withAuthBootstrap<T>(
    callback: (transaction: DatabaseExecutor) => Promise<T>,
  ): Promise<T> {
    return withAuthBootstrapTransaction(
      this.database,
      { requestId: 'identity.bootstrap' },
      callback,
    );
  }

  private withTenant<T>(
    context: StoreTenantContext,
    callback: (transaction: DatabaseExecutor) => Promise<T>,
  ): Promise<T> {
    return withTenantTransaction(this.database, toRepositoryContext(context), callback);
  }

  public async getUser(userId: string): Promise<UserRecord | null> {
    if (!isUuid(userId)) return null;
    return this.withAuth(userId, async (transaction) => {
      const rows = await transaction.execute<UserRow>(sql`
        select id, oidc_issuer, oidc_subject, email, display_name, active
        from users
        where id = ${userId}
        limit 1
      `);
      return rows[0] ? mapUser(rows[0]) : null;
    });
  }

  public async upsertOidcUser(identity: OidcIdentity): Promise<UserRecord> {
    return this.withAuthBootstrap(async (transaction) => {
      const rows = await transaction.execute<UserRow>(sql`
        insert into users (oidc_issuer, oidc_subject, email, display_name, active)
        values (${identity.issuer}, ${identity.subject}, ${normalizeEmail(identity.email)}, ${identity.displayName ?? identity.email}, true)
        on conflict (oidc_issuer, oidc_subject)
        do update set
          email = excluded.email,
          display_name = excluded.display_name,
          updated_at = now()
        returning id, oidc_issuer, oidc_subject, email, display_name, active
      `);
      const row = rows[0];
      if (!row) throw new Error('user_upsert_failed');
      return mapUser(row);
    });
  }

  public async createSession(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    await this.withAuth(userId, async (transaction) => {
      await transaction.execute(sql`
        insert into sessions (token_hash, user_id, expires_at, absolute_expires_at)
        values (
          ${hashToken(token)},
          ${userId},
          ${new Date(now + SESSION_TTL_MS).toISOString()},
          ${new Date(now + SESSION_ABSOLUTE_TTL_MS).toISOString()}
        )
      `);
      return undefined;
    });
    return token;
  }

  public async getSession(token: string): Promise<SessionRecord | null> {
    return this.withAuthBootstrap(async (transaction) => {
      const rows = await transaction.execute<SessionRow>(sql`
        select token_hash, user_id, expires_at, selected_tenant_id
        from sessions
        where token_hash = ${hashToken(token)}
          and expires_at > now()
          and (absolute_expires_at is null or absolute_expires_at > now())
        limit 1
      `);
      return rows[0] ? mapSession(rows[0]) : null;
    });
  }

  public async revokeSession(token: string): Promise<void> {
    const record = await this.getSession(token);
    if (!record) return;
    await this.withAuth(record.userId, async (transaction) => {
      await transaction.execute(sql`
        delete from sessions
        where token_hash = ${hashToken(token)} and user_id = ${record.userId}::uuid
      `);
      return undefined;
    });
  }

  public async revokeAllSessions(userId: string): Promise<number> {
    return this.withAuth(userId, async (transaction) => {
      const rows = await transaction.execute<{ token_hash: string }>(sql`
        delete from sessions where user_id = ${userId}::uuid returning token_hash
      `);
      return rows.length;
    });
  }

  public async refreshSession(
    token: string,
  ): Promise<{ session: SessionRecord; token: string } | null> {
    const record = await this.getSession(token);
    if (!record) return null;
    const nextToken = randomBytes(32).toString('base64url');
    return this.withAuth(record.userId, async (transaction) => {
      const rows = await transaction.execute<SessionRow>(sql`
        update sessions
        set
          token_hash = ${hashToken(nextToken)},
          expires_at = least(now() + interval '8 hours', coalesce(absolute_expires_at, now() + interval '30 days')),
          rotated_at = now()
        where token_hash = ${hashToken(token)}
          and user_id = ${record.userId}::uuid
          and expires_at > now()
          and (absolute_expires_at is null or absolute_expires_at > now())
        returning token_hash, user_id, expires_at, selected_tenant_id
      `);
      const row = rows[0];
      if (!row) return null;
      return { session: mapSession(row), token: nextToken };
    });
  }

  public async selectTenant(token: string, tenantId: string): Promise<void> {
    const record = await this.getSession(token);
    if (!record) throw new Error('session_not_found');
    await this.withAuth(record.userId, async (transaction) => {
      await transaction.execute(sql`
        update sessions
        set selected_tenant_id = ${tenantId}::uuid
        where token_hash = ${hashToken(token)}
          and user_id = ${record.userId}::uuid
          and expires_at > now()
      `);
      return undefined;
    });
  }

  public async getOrganizationBySlug(slug: string): Promise<OrganizationRecord | null> {
    if (!slug.trim()) return null;
    // Organization resolution happens before a tenant is selected, so it runs
    // on the credential path (platform_auth) with a column-scoped SELECT policy
    // instead of the legacy SECURITY DEFINER helper.
    return this.withAuthBootstrap(async (transaction) => {
      const rows = await transaction.execute<OrganizationRow>(sql`
        select id, slug, name, status
        from organizations
        where slug = ${slug}
        limit 1
      `);
      return rows[0] ? mapOrganization(rows[0]) : null;
    });
  }

  public async getOrganization(organizationId: string): Promise<OrganizationRecord | null> {
    if (!isUuid(organizationId)) return null;
    return this.withAuthBootstrap(async (transaction) => {
      const rows = await transaction.execute<OrganizationRow>(sql`
        select id, slug, name, status
        from organizations
        where id = ${organizationId}::uuid
        limit 1
      `);
      return rows[0] ? mapOrganization(rows[0]) : null;
    });
  }

  public async getActiveMembership(
    context: StoreTenantContext,
    userId: string,
  ): Promise<MembershipRecord | null> {
    return this.withTenant(context, async (transaction) => {
      const rows = await transaction.execute<MembershipRow>(sql`
        select id, tenant_id, user_id, role, active
        from memberships
        where tenant_id = ${context.tenantId}::uuid
          and user_id = ${userId}::uuid
          and active = true
        limit 1
      `);
      return rows[0] ? mapMembership(rows[0]) : null;
    });
  }

  public async listMembershipsForUser(userId: string): Promise<MembershipRecord[]> {
    if (!isUuid(userId)) return [];
    return this.withAuth(userId, async (transaction) => {
      const rows = await transaction.execute<MembershipRow>(sql`
        select id, tenant_id, user_id, role, active
        from platform_list_my_memberships()
      `);
      return rows.map(mapMembership);
    });
  }

  public async listMembershipsForOrganization(
    context: StoreTenantContext,
  ): Promise<MembershipRecord[]> {
    return this.withTenant(context, async (transaction) => {
      const rows = await transaction.execute<MembershipRow>(sql`
        select id, tenant_id, user_id, role, active
        from memberships
        where tenant_id = ${context.tenantId}::uuid
          and active = true
        order by created_at, id
      `);
      return rows.map(mapMembership);
    });
  }

  public async listMembershipsWithUsers(
    context: StoreTenantContext,
    options: { limit?: number | undefined; cursor?: string | undefined } = {},
  ): Promise<MembershipPage> {
    // tenant_users is the tenant-scoped projection of the global users table
    // (the tenant role cannot read oidc columns). One join replaces the
    // per-member getUser round trips.
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 100);
    const cursor = decodePageCursor(options.cursor);
    const after = cursor ? sql`and (m.created_at, m.id) > ${pageCursorBoundary(cursor)}` : sql``;
    return this.withTenant(context, async (transaction) => {
      const rows = await transaction.execute<
        MembershipRow & {
          user_ref: string;
          email: string;
          display_name: string;
          user_active: boolean;
          cursor_created_at: string;
        }
      >(sql`
        select
          m.id,
          m.tenant_id,
          m.user_id,
          m.role,
          m.active,
          u.id as user_ref,
          u.email,
          u.display_name,
          u.active as user_active,
          m.created_at::text as cursor_created_at
        from memberships m
        left join tenant_users u on u.membership_id = m.id and u.id = m.user_id
        where m.tenant_id = ${context.tenantId}::uuid
          and m.active = true
          ${after}
        order by m.created_at, m.id
        limit ${limit + 1}
      `);
      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const items = page.map((row): MembershipUserView => {
        const membership = mapMembership(row);
        // A membership whose user row disappeared is still returned (the
        // in-memory adapter behaves the same) but without a user projection.
        if (!row.user_ref) return { membership, user: null };
        return {
          membership,
          user: {
            id: row.user_ref,
            email: row.email,
            displayName: row.display_name,
            status: row.user_active ? 'active' : 'suspended',
          },
        };
      });
      const last = page[page.length - 1];
      const nextCursor =
        hasMore && last
          ? encodePageCursor({ createdAt: last.cursor_created_at, id: last.id })
          : null;
      return { items, nextCursor };
    });
  }

  public async listBranches(context: StoreTenantContext): Promise<BranchRecord[]> {
    return this.withTenant(context, async (transaction) => {
      // Dual-read: try with description (expand), fallback without if column missing (vN compat)
      try {
        const rows = await transaction.execute<BranchRow>(sql`
          select id, tenant_id, slug, name, coalesce(description,'') as description, active
          from branches
          where tenant_id = ${context.tenantId}::uuid
          order by slug, id
        `);
        return rows.map(mapBranch);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes('description') && msg.includes('does not exist')) {
          const rows = await transaction.execute<BranchRow>(sql`
            select id, tenant_id, slug, name, active
            from branches
            where tenant_id = ${context.tenantId}::uuid
            order by slug, id
          `);
          return rows.map(mapBranch);
        }
        throw error;
      }
    });
  }

  public async createBranch(
    context: StoreTenantContext,
    input: { slug: string; name: string; description?: string | null },
  ): Promise<BranchRecord> {
    return this.withTenant(context, async (transaction) => {
      // Dual-write: try with description (vN+1), fallback without if column missing (vN)
      try {
        const rows = await transaction.execute<BranchRow>(sql`
          insert into branches (tenant_id, slug, name, description, active, created_by)
          values (${context.tenantId}::uuid, ${input.slug}, ${input.name}, ${input.description ?? null}, true, ${context.userId ?? null}::uuid)
          returning id, tenant_id, slug, name, coalesce(description,'') as description, active
        `);
        const row = rows[0];
        if (!row) throw new Error('branch_create_failed');
        return mapBranch(row);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes('description') && msg.includes('does not exist')) {
          const rows = await transaction.execute<BranchRow>(sql`
            insert into branches (tenant_id, slug, name, active, created_by)
            values (${context.tenantId}::uuid, ${input.slug}, ${input.name}, true, ${context.userId ?? null}::uuid)
            returning id, tenant_id, slug, name, active
          `);
          const row = rows[0];
          if (!row) throw new Error('branch_create_failed');
          return mapBranch(row);
        }
        if (isPostgresError(error, '23505')) throw new Error('branch_slug_taken');
        throw error;
      }
    });
  }

  public async updateBranch(
    context: StoreTenantContext,
    branchId: string,
    patch: { name?: string; description?: string | null },
  ): Promise<BranchRecord | null> {
    return this.withTenant(context, async (transaction) => {
      // Check existence and tenant scoping
      const existing = await transaction
        .execute<BranchRow>(
          sql`
        select id, tenant_id, slug, name, coalesce(description,'') as description, active from branches where id = ${branchId}::uuid and tenant_id = ${context.tenantId}::uuid limit 1
      `,
        )
        .catch(async (err) => {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('description') && msg.includes('does not exist')) {
            return transaction.execute<BranchRow>(
              sql`select id, tenant_id, slug, name, active from branches where id = ${branchId}::uuid and tenant_id = ${context.tenantId}::uuid limit 1`,
            );
          }
          throw err;
        });
      if (existing.length === 0) return null;
      try {
        const row = await transaction.execute<BranchRow>(sql`
          update branches
          set
            name = coalesce(${patch.name ?? null}::text, name),
            description = case when ${patch.description !== undefined}::boolean then ${patch.description ?? null}::text else description end,
            updated_at = now()
          where id = ${branchId}::uuid and tenant_id = ${context.tenantId}::uuid
          returning id, tenant_id, slug, name, coalesce(description,'') as description, active
        `);
        return row[0] ? mapBranch(row[0]) : null;
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes('description') && msg.includes('does not exist')) {
          if (patch.description !== undefined) throw new Error('description_not_supported');
          const row = await transaction.execute<BranchRow>(sql`
            update branches set name = coalesce(${patch.name ?? null}::text, name), updated_at = now() where id = ${branchId}::uuid and tenant_id = ${context.tenantId}::uuid returning id, tenant_id, slug, name, active
          `);
          return row[0] ? mapBranch(row[0]) : null;
        }
        throw error;
      }
    });
  }

  public async createOrganization(input: CreateOrganizationInput): Promise<OrganizationRecord> {
    const organizationId = randomUUID();
    const context: StoreTenantContext = {
      tenantId: organizationId,
      requestId: input.requestId ?? 'organization.create',
      userId: input.ownerUserId,
    };
    try {
      return await this.withTenant(context, async (transaction) => {
        const organizationRows = await transaction.execute<OrganizationRow>(sql`
          insert into organizations (id, slug, name, status, created_by)
          values (${organizationId}::uuid, ${input.slug}, ${input.name}, 'active', ${input.ownerUserId}::uuid)
          returning id, slug, name, status
        `);
        await transaction.execute(sql`
          insert into memberships (tenant_id, user_id, role, active, created_by)
          values (${organizationId}::uuid, ${input.ownerUserId}::uuid, 'owner', true, ${input.ownerUserId}::uuid)
        `);
        const organization = organizationRows[0];
        if (!organization) throw new Error('organization_create_failed');
        return mapOrganization(organization);
      });
    } catch (error) {
      if (isPostgresError(error, '23505')) throw new Error('organization_slug_taken');
      throw error;
    }
  }

  public async createInvitation(input: CreateInvitationInput): Promise<CreateInvitationResult> {
    const context = input.context ?? {
      tenantId: input.organizationId,
      requestId: 'invitation.create',
      userId: input.invitedBy,
    };
    if (context.tenantId !== input.organizationId) throw new Error('tenant_context_mismatch');
    return this.withTenant(context, async (transaction) => {
      const existing = await transaction.execute<{ id: string }>(sql`
        select m.id
        from memberships m
        join users u on u.id = m.user_id
        where m.tenant_id = ${input.organizationId}::uuid
          and m.active = true
          and lower(u.email) = ${normalizeEmail(input.email)}
        limit 1
      `);
      if (existing[0]) throw new Error('member_already_exists');

      const rawToken = randomBytes(32).toString('base64url');
      const invitationRows = await transaction.execute<InvitationRow>(sql`
        insert into invitations (tenant_id, email, role, token_hash, expires_at, invited_by)
        values (
          ${input.organizationId}::uuid,
          ${normalizeEmail(input.email)},
          ${input.role},
          ${hashToken(rawToken)},
          ${new Date(Date.now() + (input.expiresInMs ?? INVITATION_TTL_MS)).toISOString()},
          ${input.invitedBy}::uuid
        )
        returning id, tenant_id, email, role, token_hash, expires_at, invited_by, accepted_at
      `);
      const invitation = invitationRows[0];
      if (!invitation) throw new Error('invitation_create_failed');
      return { invitation: mapInvitation(invitation), rawToken };
    });
  }

  public async acceptInvitation(input: AcceptInvitationInput): Promise<InvitationRecord> {
    const context = input.context ?? {
      tenantId: input.expectedOrganizationId,
      requestId: 'invitation.accept',
      userId: input.userId,
    };
    if (context.tenantId !== input.expectedOrganizationId)
      throw new Error('tenant_context_mismatch');
    return this.withTenant(context, async (transaction) => {
      const rows = await transaction.execute<InvitationRow>(sql`
        select id, tenant_id, email, role, token_hash, expires_at, invited_by, accepted_at
        from invitations
        where tenant_id = ${input.expectedOrganizationId}::uuid
          and token_hash = ${hashToken(input.rawToken)}
        for update
      `);
      const invitation = rows[0];
      if (
        !invitation ||
        invitation.accepted_at ||
        timestampToMillis(invitation.expires_at) <= Date.now()
      ) {
        throw new Error('invitation_invalid');
      }
      if (invitation.email !== normalizeEmail(input.email)) {
        throw new Error('invitation_email_mismatch');
      }

      const existing = await transaction.execute<MembershipRow>(sql`
        select id, tenant_id, user_id, role, active
        from memberships
        where tenant_id = ${input.expectedOrganizationId}::uuid
          and user_id = ${input.userId}::uuid
          and active = true
        limit 1
      `);
      await transaction.execute(sql`
        update invitations set accepted_at = now() where id = ${invitation.id}::uuid
      `);
      if (!existing[0]) {
        await transaction.execute(sql`
          insert into memberships (tenant_id, user_id, role, active, created_by)
          values (${input.expectedOrganizationId}::uuid, ${input.userId}::uuid, ${invitation.role}, true, ${invitation.invited_by}::uuid)
        `);
      }
      return {
        ...mapInvitation(invitation),
        acceptedAt: Date.now(),
      };
    });
  }

  public async getMembership(
    context: StoreTenantContext,
    membershipId: string,
  ): Promise<MembershipRecord | null> {
    return this.withTenant(context, async (transaction) => {
      const rows = await transaction.execute<MembershipRow>(sql`
        select id, tenant_id, user_id, role, active
        from memberships
        where id = ${membershipId}::uuid
          and tenant_id = ${context.tenantId}::uuid
        limit 1
      `);
      return rows[0] ? mapMembership(rows[0]) : null;
    });
  }

  public async updateMembershipRole(
    context: StoreTenantContext,
    membershipId: string,
    role: Role,
  ): Promise<MembershipRecord> {
    return this.withTenant(context, async (transaction) => {
      // Serialize owner-affecting changes per tenant. Row locks alone are not
      // enough: two concurrent demotions of two different owners each see the
      // other owner and both commit, leaving zero owners.
      await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${context.tenantId}))`);
      const currentRows = await transaction.execute<MembershipRow>(sql`
        select id, tenant_id, user_id, role, active
        from memberships
        where id = ${membershipId}::uuid
          and tenant_id = ${context.tenantId}::uuid
        for update
      `);
      const current = currentRows[0];
      if (!current || !current.active) throw new Error('membership_not_found');
      if (current.role === 'owner' && role !== 'owner') {
        const owners = await transaction.execute<{ count: string }>(sql`
          select count(*)::text as count
          from memberships
          where tenant_id = ${context.tenantId}::uuid
            and active = true
            and role = 'owner'
            and id <> ${membershipId}::uuid
        `);
        if (owners[0]?.count === '0') throw new Error('last_owner');
      }
      const rows = await transaction.execute<MembershipRow>(sql`
        update memberships
        set role = ${role}, updated_at = now()
        where id = ${membershipId}::uuid
          and tenant_id = ${context.tenantId}::uuid
        returning id, tenant_id, user_id, role, active
      `);
      const updated = rows[0];
      if (!updated) throw new Error('membership_not_found');
      return mapMembership(updated);
    });
  }

  public async removeMembership(
    context: StoreTenantContext,
    membershipId: string,
  ): Promise<MembershipRecord> {
    return this.withTenant(context, async (transaction) => {
      await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${context.tenantId}))`);
      const currentRows = await transaction.execute<MembershipRow>(sql`
        select id, tenant_id, user_id, role, active
        from memberships
        where id = ${membershipId}::uuid
          and tenant_id = ${context.tenantId}::uuid
        for update
      `);
      const current = currentRows[0];
      if (!current || !current.active) throw new Error('membership_not_found');
      if (current.role === 'owner') {
        const owners = await transaction.execute<{ count: string }>(sql`
          select count(*)::text as count
          from memberships
          where tenant_id = ${context.tenantId}::uuid
            and active = true
            and role = 'owner'
            and id <> ${membershipId}::uuid
        `);
        if (owners[0]?.count === '0') throw new Error('last_owner');
      }
      const rows = await transaction.execute<MembershipRow>(sql`
        update memberships
        set active = false, updated_at = now()
        where id = ${membershipId}::uuid
          and tenant_id = ${context.tenantId}::uuid
        returning id, tenant_id, user_id, role, active
      `);
      const removed = rows[0];
      if (!removed) throw new Error('membership_not_found');
      // A revoked membership must not leave working machine credentials behind.
      await transaction.execute(sql`
        update api_keys
        set revoked_at = now(), updated_at = now()
        where tenant_id = ${context.tenantId}::uuid
          and created_by = ${removed.user_id}::uuid
          and revoked_at is null
      `);
      return mapMembership(removed);
    });
  }

  public async addAudit(record: Omit<AuditRecord, 'id' | 'at'>): Promise<AuditRecord> {
    const metadata: Record<string, string> = { ...(record.metadata ?? {}) };
    const resourceId = isUuid(record.resourceId) ? record.resourceId : null;
    if (record.resourceId && !resourceId) metadata.resourceRef = record.resourceId;

    const insert = async (
      transaction: DatabaseExecutor,
      table: 'audit_log' | 'platform_audit_log',
    ): Promise<AuditRecord> => {
      if (table === 'platform_audit_log') {
        // platform_auth may INSERT global rows but has no SELECT policy on the
        // table (platform_auditor reads them), so RETURNING would violate RLS.
        const id = randomUUID();
        const at = Date.now();
        await transaction.execute(sql`
          insert into platform_audit_log (id, tenant_id, actor_user_id, action, resource_id, request_id, trace_id, ip, result, metadata, created_at)
          values (
            ${id}::uuid,
            null,
            ${record.actorUserId}::uuid,
            ${record.action},
            ${resourceId ? sql`${resourceId}::uuid` : sql`null`},
            ${record.requestId},
            ${record.traceId ?? null},
            ${record.ip ?? null},
            ${record.result ?? null},
            ${JSON.stringify(metadata)}::jsonb,
            ${new Date(at).toISOString()}::timestamptz
          )
        `);
        return {
          id,
          action: record.action,
          actorUserId: record.actorUserId,
          requestId: record.requestId,
          ...(record.traceId ? { traceId: record.traceId } : {}),
          ...(record.ip ? { ip: record.ip } : {}),
          ...(record.result ? { result: record.result } : {}),
          at,
          metadata,
        };
      }
      const rows = await transaction.execute<AuditRow>(sql`
        insert into audit_log (tenant_id, actor_user_id, action, resource_id, request_id, trace_id, ip, result, metadata)
        values (
          ${record.tenantId ? sql`${record.tenantId}::uuid` : sql`null`},
          ${record.actorUserId}::uuid,
          ${record.action},
          ${resourceId ? sql`${resourceId}::uuid` : sql`null`},
          ${record.requestId},
          ${record.traceId ?? null},
          ${record.ip ?? null},
          ${record.result ?? null},
          ${JSON.stringify(metadata)}::jsonb
        )
        returning id, tenant_id, actor_user_id, action, resource_id, request_id, trace_id, ip, result, created_at, metadata
      `);
      const row = rows[0];
      if (!row) throw new Error('audit_create_failed');
      return mapAudit(row);
    };

    if (record.tenantId) {
      // Bind the actor so audit_log's insert policy and actor guard agree.
      return this.withTenant(
        { tenantId: record.tenantId, requestId: record.requestId, userId: record.actorUserId },
        (transaction) => insert(transaction, 'audit_log'),
      );
    }
    return this.withAuthBootstrap((transaction) => insert(transaction, 'platform_audit_log'));
  }

  public async listAudit(
    context: StoreTenantContext,
    options: {
      limit?: number | undefined;
      cursor?: string | undefined;
      action?: string | undefined;
    } = {},
  ): Promise<AuditPage> {
    return this.withTenant(context, async (transaction) => {
      const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
      const action = options.action ?? null;
      const cursor = decodePageCursor(options.cursor);
      const after = cursor ? sql`and (created_at, id) > ${pageCursorBoundary(cursor)}` : sql``;
      const rows = await transaction.execute<AuditRow & { cursor_created_at: string }>(sql`
        select id, tenant_id, actor_user_id, action, resource_id, request_id, trace_id, ip, result, created_at, metadata,
               created_at::text as cursor_created_at
        from audit_log
        where tenant_id = ${context.tenantId}::uuid
          and (${action}::text is null or action = ${action})
          ${after}
        order by created_at, id
        limit ${limit + 1}
      `);
      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const last = page[page.length - 1];
      const nextCursor =
        hasMore && last
          ? encodePageCursor({ createdAt: last.cursor_created_at, id: last.id })
          : null;
      return { items: page.map(mapAudit), nextCursor };
    });
  }
}

function isPostgresError(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}
