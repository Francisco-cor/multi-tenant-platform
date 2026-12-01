import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { OidcIdentity } from '@platform/auth';
import type { MembershipStatus, OrganizationStatus, Role } from '@platform/domain';
import { decodePageCursor, encodePageCursor } from './pagination.js';

export type UserStatus = 'active' | 'suspended';

export interface UserRecord {
  id: string;
  subject: string;
  issuer: string;
  email: string;
  displayName: string;
  status: UserStatus;
  /**
   * Whether the IdP asserted `email_verified`. Persisted users were verified at
   * login; in-memory seed users are treated as verified fixtures.
   */
  emailVerified?: boolean;
}

export interface OrganizationRecord {
  id: string;
  slug: string;
  name: string;
  status: OrganizationStatus;
}

export interface BranchRecord {
  id: string;
  organizationId: string;
  slug: string;
  name: string;
  description?: string | null;
  status: 'active' | 'archived';
}

export interface MembershipRecord {
  id: string;
  userId: string;
  organizationId: string;
  role: Role;
  status: MembershipStatus;
}

export interface InvitationRecord {
  id: string;
  organizationId: string;
  email: string;
  role: Role;
  tokenHash: string;
  expiresAt: number;
  invitedBy: string;
  acceptedAt?: number;
}

export interface SessionRecord {
  tokenHash: string;
  userId: string;
  expiresAt: number;
  absoluteExpiresAt?: number;
  selectedTenantId?: string;
}

export interface StoreTenantContext {
  tenantId: string;
  requestId: string;
  userId?: string;
}

export type AuditAction =
  | 'login'
  | 'logout'
  | 'invitation.created'
  | 'invitation.accepted'
  | 'organization.created'
  | 'organization.switched'
  | 'branch.created'
  | 'branch.updated'
  | 'branch.deleted'
  | 'membership.role_changed'
  | 'membership.removed'
  | 'inventory.reserved'
  | 'inventory.adjust'
  | 'inventory.released'
  | 'inventory.consumed'
  | 'file.finalized'
  | 'file.expired'
  | 'file.deleted'
  | 'order.created'
  | 'order.replayed'
  | 'order.paid'
  | 'payment.created'
  | 'payment.paid'
  | 'payment.failed'
  | 'payment.webhook'
  | 'payment.webhook_rejected'
  | 'payment.webhook_unresolved'
  | 'webhook.created'
  | 'webhook.updated'
  | 'webhook.deleted'
  | 'webhook.replayed'
  | 'webhook.secret_rotated'
  | 'api_key.created'
  | 'api_key.revoked'
  | 'api_key.rotated'
  | 'dlq.replayed'
  | 'dlq.discarded'
  | 'automation.created'
  | 'flag.updated'
  | 'tenant_settings.updated';

export interface AuditRecord {
  id: string;
  action: AuditAction;
  actorUserId: string;
  tenantId?: string | undefined;
  resourceId?: string | undefined;
  requestId: string;
  traceId?: string | undefined;
  ip?: string | undefined;
  result?: 'success' | 'failure' | undefined;
  at: number;
  metadata?: Record<string, string> | undefined;
}

export interface AuditPage {
  items: AuditRecord[];
  nextCursor: string | null;
}

export interface CreateInvitationInput {
  organizationId: string;
  email: string;
  role: Role;
  invitedBy: string;
  expiresInMs?: number;
  context?: StoreTenantContext;
}

export interface CreateOrganizationInput {
  name: string;
  slug: string;
  ownerUserId: string;
  requestId?: string;
}

export interface AcceptInvitationInput {
  rawToken: string;
  userId: string;
  email: string;
  expectedOrganizationId: string;
  context?: StoreTenantContext;
}

export interface CreateInvitationResult {
  invitation: InvitationRecord;
  rawToken: string;
}

export interface MembershipUserView {
  membership: MembershipRecord;
  user: {
    id: string;
    email: string;
    displayName: string;
    status: UserStatus;
  } | null;
}

export interface MembershipPage {
  items: MembershipUserView[];
  nextCursor: string | null;
}

export interface IdentityStore {
  getUser(userId: string): UserRecord | PromiseLike<UserRecord | null> | null;
  upsertOidcUser(identity: OidcIdentity): UserRecord | PromiseLike<UserRecord>;
  createSession(userId: string): string | PromiseLike<string>;
  getSession(token: string): SessionRecord | PromiseLike<SessionRecord | null> | null;
  revokeSession(token: string): void | PromiseLike<void>;
  revokeAllSessions(userId: string): number | PromiseLike<number>;
  refreshSession(
    token: string,
  ):
    | { session: SessionRecord; token: string }
    | PromiseLike<{ session: SessionRecord; token: string } | null>
    | null;
  selectTenant(token: string, tenantId: string): void | PromiseLike<void>;
  getOrganizationBySlug(
    slug: string,
  ): OrganizationRecord | PromiseLike<OrganizationRecord | null> | null;
  getOrganization(
    organizationId: string,
  ): OrganizationRecord | PromiseLike<OrganizationRecord | null> | null;
  getActiveMembership(
    context: StoreTenantContext,
    userId: string,
  ): MembershipRecord | PromiseLike<MembershipRecord | null> | null;
  listMembershipsForUser(userId: string): MembershipRecord[] | PromiseLike<MembershipRecord[]>;
  listMembershipsForOrganization(
    context: StoreTenantContext,
  ): MembershipRecord[] | PromiseLike<MembershipRecord[]>;
  /**
   * Memberships plus the member's display projection in one shot. Persistent
   * adapters must resolve all users with a single tenant-scoped query instead
   * of one lookup per member (N+1).
   */
  listMembershipsWithUsers(
    context: StoreTenantContext,
    options?: { limit?: number | undefined; cursor?: string | undefined },
  ): MembershipPage | PromiseLike<MembershipPage>;
  listBranches(context: StoreTenantContext): BranchRecord[] | PromiseLike<BranchRecord[]>;
  createBranch?(
    context: StoreTenantContext,
    input: { slug: string; name: string; description?: string | null },
  ): BranchRecord | PromiseLike<BranchRecord>;
  updateBranch?(
    context: StoreTenantContext,
    branchId: string,
    patch: { name?: string; description?: string | null },
  ): BranchRecord | PromiseLike<BranchRecord | null> | null;
  createOrganization(
    input: CreateOrganizationInput,
  ): OrganizationRecord | PromiseLike<OrganizationRecord>;
  createInvitation(
    input: CreateInvitationInput,
  ): CreateInvitationResult | PromiseLike<CreateInvitationResult>;
  acceptInvitation(input: AcceptInvitationInput): InvitationRecord | PromiseLike<InvitationRecord>;
  getMembership(
    context: StoreTenantContext,
    membershipId: string,
  ): MembershipRecord | PromiseLike<MembershipRecord | null> | null;
  updateMembershipRole(
    context: StoreTenantContext,
    membershipId: string,
    role: Role,
  ): MembershipRecord | PromiseLike<MembershipRecord>;
  removeMembership(
    context: StoreTenantContext,
    membershipId: string,
  ): MembershipRecord | PromiseLike<MembershipRecord>;
  addAudit(record: Omit<AuditRecord, 'id' | 'at'>): AuditRecord | PromiseLike<AuditRecord>;
  listAudit(
    context: StoreTenantContext,
    options?: {
      limit?: number | undefined;
      cursor?: string | undefined;
      action?: string | undefined;
    },
  ): AuditPage | PromiseLike<AuditPage>;
  close?: () => void | PromiseLike<void>;
}

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const SESSION_ABSOLUTE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const INVITATION_TTL_MS = 48 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function newId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}

export class InMemoryIdentityStore {
  readonly users = new Map<string, UserRecord>();
  readonly organizations = new Map<string, OrganizationRecord>();
  readonly branches = new Map<string, BranchRecord>();
  readonly memberships = new Map<string, MembershipRecord>();
  readonly invitations = new Map<string, InvitationRecord>();
  readonly sessions = new Map<string, SessionRecord>();
  readonly auditLog: AuditRecord[] = [];

  constructor(seedDemoData = true) {
    if (seedDemoData) this.seedDemoData();
  }

  private seedDemoData(): void {
    const acme: OrganizationRecord = {
      id: 'tenant-acme',
      slug: 'acme',
      name: 'Acme Industries',
      status: 'active',
    };
    const contoso: OrganizationRecord = {
      id: 'tenant-contoso',
      slug: 'contoso',
      name: 'Contoso Retail',
      status: 'active',
    };
    this.organizations.set(acme.id, acme);
    this.organizations.set(contoso.id, contoso);

    this.addSeedUser('user-alice', 'alice', 'alice@example.test', 'Alice Owner');
    this.addSeedUser('user-acme-only', 'acme-only', 'acme-only@example.test', 'Acme Operator');
    this.addSeedUser(
      'user-contoso-only',
      'contoso-only',
      'contoso-only@example.test',
      'Contoso Owner',
    );
    this.addSeedMembership('membership-alice-acme', 'user-alice', acme.id, 'owner');
    this.addSeedMembership('membership-alice-contoso', 'user-alice', contoso.id, 'manager');
    this.addSeedMembership('membership-acme-only', 'user-acme-only', acme.id, 'operator');
    this.addSeedMembership('membership-contoso-only', 'user-contoso-only', contoso.id, 'owner');
    this.addSeedBranch('branch-acme-main', acme.id, 'main', 'Acme Main');
    this.addSeedBranch('branch-contoso-main', contoso.id, 'main', 'Contoso Main');
  }

  private addSeedUser(id: string, subject: string, email: string, displayName: string): void {
    this.users.set(id, {
      id,
      subject,
      issuer: 'http://localhost:5556/dex',
      email,
      displayName,
      status: 'active',
    });
  }

  private addSeedMembership(id: string, userId: string, organizationId: string, role: Role): void {
    this.memberships.set(id, { id, userId, organizationId, role, status: 'active' });
  }

  private addSeedBranch(
    id: string,
    organizationId: string,
    slug: string,
    name: string,
    description?: string,
  ): void {
    this.branches.set(id, {
      id,
      organizationId,
      slug,
      name,
      ...(description !== undefined ? { description } : {}),
      status: 'active',
    });
  }

  upsertOidcUser(identity: OidcIdentity): UserRecord {
    const existing = [...this.users.values()].find(
      (user) => user.issuer === identity.issuer && user.subject === identity.subject,
    );
    if (existing) {
      existing.email = normalizeEmail(identity.email);
      existing.displayName = identity.displayName ?? existing.displayName;
      if (identity.emailVerified !== undefined) existing.emailVerified = identity.emailVerified;
      return existing;
    }
    const user: UserRecord = {
      id: newId('user'),
      subject: identity.subject,
      issuer: identity.issuer,
      email: normalizeEmail(identity.email),
      displayName: identity.displayName ?? identity.email,
      status: 'active',
      emailVerified: identity.emailVerified ?? true,
    };
    this.users.set(user.id, user);
    return user;
  }

  getUser(userId: string): UserRecord | null {
    return this.users.get(userId) ?? null;
  }

  getUserByEmail(email: string): UserRecord | null {
    const normalizedEmail = normalizeEmail(email);
    return [...this.users.values()].find((user) => user.email === normalizedEmail) ?? null;
  }

  createSession(userId: string, now = Date.now()): string {
    const token = randomBytes(32).toString('base64url');
    const record: SessionRecord = {
      tokenHash: hashToken(token),
      userId,
      expiresAt: now + SESSION_TTL_MS,
      absoluteExpiresAt: now + SESSION_ABSOLUTE_TTL_MS,
    };
    this.sessions.set(record.tokenHash, record);
    return token;
  }

  getSession(token: string, now = Date.now()): SessionRecord | null {
    const tokenHash = hashToken(token);
    const session = this.sessions.get(tokenHash);
    if (
      !session ||
      session.expiresAt <= now ||
      (session.absoluteExpiresAt !== undefined && session.absoluteExpiresAt <= now)
    ) {
      this.sessions.delete(tokenHash);
      return null;
    }
    return session;
  }

  revokeSession(token: string): void {
    this.sessions.delete(hashToken(token));
  }

  revokeAllSessions(userId: string): number {
    let revoked = 0;
    for (const [tokenHash, session] of this.sessions) {
      if (session.userId === userId) {
        this.sessions.delete(tokenHash);
        revoked += 1;
      }
    }
    return revoked;
  }

  refreshSession(
    token: string,
    now = Date.now(),
  ): { session: SessionRecord; token: string } | null {
    const record = this.getSession(token, now);
    if (!record) return null;
    this.sessions.delete(record.tokenHash);
    const nextToken = randomBytes(32).toString('base64url');
    const next: SessionRecord = {
      ...record,
      tokenHash: hashToken(nextToken),
      expiresAt: Math.min(
        now + SESSION_TTL_MS,
        record.absoluteExpiresAt ?? now + SESSION_ABSOLUTE_TTL_MS,
      ),
    };
    this.sessions.set(next.tokenHash, next);
    return { session: next, token: nextToken };
  }

  selectTenant(token: string, tenantId: string): void {
    const session = this.getSession(token);
    if (!session) throw new Error('session_not_found');
    session.selectedTenantId = tenantId;
  }

  getOrganizationBySlug(slug: string): OrganizationRecord | null {
    return (
      [...this.organizations.values()].find((organization) => organization.slug === slug) ?? null
    );
  }

  getOrganization(organizationId: string): OrganizationRecord | null {
    return this.organizations.get(organizationId) ?? null;
  }

  getMembership(
    contextOrMembershipId: StoreTenantContext | string,
    maybeMembershipId?: string,
  ): MembershipRecord | null {
    const membershipId =
      typeof contextOrMembershipId === 'string' ? contextOrMembershipId : maybeMembershipId;
    return membershipId ? (this.memberships.get(membershipId) ?? null) : null;
  }

  getActiveMembership(
    contextOrUserId: StoreTenantContext | string,
    userIdOrOrganizationId: string,
  ): MembershipRecord | null {
    const userId = typeof contextOrUserId === 'string' ? contextOrUserId : userIdOrOrganizationId;
    const organizationId =
      typeof contextOrUserId === 'string' ? userIdOrOrganizationId : contextOrUserId.tenantId;
    return (
      [...this.memberships.values()].find(
        (membership) =>
          membership.userId === userId &&
          membership.organizationId === organizationId &&
          membership.status === 'active',
      ) ?? null
    );
  }

  listMembershipsForUser(userId: string): MembershipRecord[] {
    return [...this.memberships.values()].filter(
      (membership) => membership.userId === userId && membership.status === 'active',
    );
  }

  listMembershipsForOrganization(
    contextOrOrganizationId: StoreTenantContext | string,
  ): MembershipRecord[] {
    const organizationId =
      typeof contextOrOrganizationId === 'string'
        ? contextOrOrganizationId
        : contextOrOrganizationId.tenantId;
    return [...this.memberships.values()].filter(
      (membership) =>
        membership.organizationId === organizationId && membership.status !== 'removed',
    );
  }

  listMembershipsWithUsers(
    contextOrOrganizationId: StoreTenantContext | string,
    options: { limit?: number | undefined; cursor?: string | undefined } = {},
  ): MembershipPage {
    const all = this.listMembershipsForOrganization(contextOrOrganizationId);
    const cursor = decodePageCursor(options.cursor);
    let start = 0;
    if (cursor) {
      const index = all.findIndex((membership) => membership.id === cursor.id);
      if (index >= 0) start = index + 1;
    }
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 100);
    const page = all.slice(start, start + limit + 1);
    const hasMore = page.length > limit;
    const items = (hasMore ? page.slice(0, limit) : page).map((membership) => {
      const user = this.users.get(membership.userId) ?? null;
      return {
        membership,
        user: user
          ? {
              id: user.id,
              email: user.email,
              displayName: user.displayName,
              status: user.status,
            }
          : null,
      };
    });
    const last = items[items.length - 1];
    const nextCursor =
      hasMore && last ? encodePageCursor({ createdAt: 0, id: last.membership.id }) : null;
    return { items, nextCursor };
  }

  listBranches(contextOrOrganizationId: StoreTenantContext | string): BranchRecord[] {
    const organizationId =
      typeof contextOrOrganizationId === 'string'
        ? contextOrOrganizationId
        : contextOrOrganizationId.tenantId;
    return [...this.branches.values()].filter((branch) => branch.organizationId === organizationId);
  }

  createOrganization(input: CreateOrganizationInput): OrganizationRecord {
    if (this.getOrganizationBySlug(input.slug)) throw new Error('organization_slug_taken');
    const organization: OrganizationRecord = {
      id: newId('tenant'),
      slug: input.slug,
      name: input.name,
      status: 'active',
    };
    this.organizations.set(organization.id, organization);
    const membershipId = newId('membership');
    this.memberships.set(membershipId, {
      id: membershipId,
      userId: input.ownerUserId,
      organizationId: organization.id,
      role: 'owner',
      status: 'active',
    });
    return organization;
  }

  createInvitation(input: CreateInvitationInput): CreateInvitationResult {
    const email = normalizeEmail(input.email);
    const existing = [...this.memberships.values()].find((membership) => {
      const user = this.users.get(membership.userId);
      return (
        membership.organizationId === input.organizationId &&
        membership.status === 'active' &&
        user?.email === email
      );
    });
    if (existing) throw new Error('member_already_exists');

    const rawToken = randomBytes(32).toString('base64url');
    const invitation: InvitationRecord = {
      id: newId('invitation'),
      organizationId: input.organizationId,
      email,
      role: input.role,
      tokenHash: hashToken(rawToken),
      expiresAt: Date.now() + (input.expiresInMs ?? INVITATION_TTL_MS),
      invitedBy: input.invitedBy,
    };
    this.invitations.set(invitation.id, invitation);
    return { invitation, rawToken };
  }

  acceptInvitation(input: AcceptInvitationInput): InvitationRecord {
    const tokenHash = hashToken(input.rawToken);
    const invitation = [...this.invitations.values()].find(
      (candidate) => candidate.tokenHash === tokenHash,
    );
    if (!invitation || invitation.acceptedAt || invitation.expiresAt <= Date.now()) {
      throw new Error('invitation_invalid');
    }
    if (invitation.organizationId !== input.expectedOrganizationId)
      throw new Error('invitation_invalid');
    if (invitation.email !== normalizeEmail(input.email))
      throw new Error('invitation_email_mismatch');

    const existing = this.getActiveMembership(input.userId, invitation.organizationId);
    if (existing) {
      invitation.acceptedAt = Date.now();
      return invitation;
    }

    const membership: MembershipRecord = {
      id: newId('membership'),
      userId: input.userId,
      organizationId: invitation.organizationId,
      role: invitation.role,
      status: 'active',
    };
    this.memberships.set(membership.id, membership);
    invitation.acceptedAt = Date.now();
    return invitation;
  }

  updateMembershipRole(
    contextOrMembershipId: StoreTenantContext | string,
    membershipIdOrRole: string,
    maybeRole?: Role,
  ): MembershipRecord {
    const membershipId =
      typeof contextOrMembershipId === 'string' ? contextOrMembershipId : membershipIdOrRole;
    const role =
      typeof contextOrMembershipId === 'string' ? (membershipIdOrRole as Role) : maybeRole;
    if (!role) throw new Error('membership_role_required');
    const membership = this.memberships.get(membershipId);
    if (!membership || membership.status !== 'active') throw new Error('membership_not_found');
    if (membership.role === 'owner' && role !== 'owner') {
      const otherOwner = [...this.memberships.values()].some(
        (candidate) =>
          candidate.organizationId === membership.organizationId &&
          candidate.id !== membership.id &&
          candidate.role === 'owner' &&
          candidate.status === 'active',
      );
      if (!otherOwner) throw new Error('last_owner');
    }
    membership.role = role;
    return membership;
  }

  removeMembership(
    contextOrMembershipId: StoreTenantContext | string,
    maybeMembershipId?: string,
  ): MembershipRecord {
    const membershipId =
      typeof contextOrMembershipId === 'string' ? contextOrMembershipId : maybeMembershipId;
    if (!membershipId) throw new Error('membership_id_required');
    const membership = this.memberships.get(membershipId);
    if (!membership || membership.status !== 'active') throw new Error('membership_not_found');
    if (membership.role === 'owner') {
      const otherOwner = [...this.memberships.values()].some(
        (candidate) =>
          candidate.organizationId === membership.organizationId &&
          candidate.id !== membership.id &&
          candidate.role === 'owner' &&
          candidate.status === 'active',
      );
      if (!otherOwner) throw new Error('last_owner');
    }
    membership.status = 'removed';
    return membership;
  }

  addAudit(record: Omit<AuditRecord, 'id' | 'at'>): AuditRecord {
    const audit: AuditRecord = { ...record, id: newId('audit'), at: Date.now() };
    this.auditLog.push(audit);
    return audit;
  }

  listAudit(
    contextOrTenantId: StoreTenantContext | string,
    options: {
      limit?: number | undefined;
      cursor?: string | undefined;
      action?: string | undefined;
    } = {},
  ): AuditPage {
    const tenantId =
      typeof contextOrTenantId === 'string' ? contextOrTenantId : contextOrTenantId.tenantId;
    let filtered = this.auditLog.filter((record) => record.tenantId === tenantId);
    if (options.action) filtered = filtered.filter((r) => r.action === options.action);
    const cursor = decodePageCursor(options.cursor);
    let start = 0;
    if (cursor) {
      const idx = filtered.findIndex((record) => record.id === cursor.id);
      if (idx >= 0) start = idx + 1;
    }
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
    const page = filtered.slice(start, start + limit + 1);
    const hasMore = page.length > limit;
    const items = hasMore ? page.slice(0, limit) : page;
    const last = items[items.length - 1];
    const nextCursor =
      hasMore && last
        ? encodePageCursor({ createdAt: new Date(last.at).toISOString(), id: last.id })
        : null;
    return { items, nextCursor };
  }
}
