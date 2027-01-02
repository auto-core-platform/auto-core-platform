import { Inject, Injectable, forwardRef } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { isMembershipCurrentlyValid } from '../auth/membership-validity.js';
import {
  isApiKeyPrincipal,
  type AuthenticatedUser,
} from '../auth/types/authenticated-user.js';
import { isDemoMutationAllowed } from '../landing-demo-access/demo-role-restrictions.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isPermissionId, type PermissionId } from './permission-catalogue.js';
import {
  EVERY_SITE_ASSIGNMENT,
  heldRolesOf,
  type MemberRoleState,
} from './member-roles.js';
import { MCP_TOOL_TABLE, OPERATION_TABLE } from './operation-table.js';
import { SCANNER_OPERATION_TABLE } from './operation-table.scanner.js';
import type {
  ApiKeyOperation,
  ClassifiedOperation,
  LegacyRole,
  ProtectedOperation,
} from './operation-types.js';

/** A tenant member's effective access: the union of everything the member holds. */
export type EffectiveAccess = {
  /** The strongest role held (`primaryRoleOf`); null for a member without a system role or flag. */
  role: LegacyRole | null;
  permissions: ReadonlySet<PermissionId>;
  /** Every role held; absent for the access of one single role. */
  roles?: readonly LegacyRole[];
  /** What `permissionsVersion` derives from besides the permissions. */
  fence?: AccessFence;
  /** The part of `permissions` that custom roles (roles without a system key) grant. */
  customPermissions?: ReadonlySet<PermissionId>;
};

export type AccessFence = {
  authorizationVersion: number;
  isOwner: boolean;
  isDemo: boolean;
  /** `id:version` of every active assigned role, sorted. */
  roleVersions: readonly string[];
};

/** Every role of the access, also when only one is recorded. */
function rolesOf(access: EffectiveAccess): readonly LegacyRole[] {
  return access.roles ?? (access.role ? [access.role] : []);
}

/** No role and no permission: only own-session and context routes remain. */
function holdsNothing(access: EffectiveAccess): boolean {
  return rolesOf(access).length === 0 && access.permissions.size === 0;
}

export type OperationRequest = { method: string; path: string };

const LEGACY_ROLES: readonly LegacyRole[] = [
  'OWNER',
  'ADMIN',
  'TECH',
  'SALES',
  'DEMO',
  'ACCOUNTING',
];

/**
 * The code-defined permissions of each system role and of the OWNER and DEMO baselines: a role holds every permission that a protected operation grants it in the 1a table.
 * OWNER and DEMO are baselines of the same table; the DEMO request mask is applied in `isOperationAllowed`.
 */
const PERMISSIONS_BY_ROLE: Readonly<Record<LegacyRole, Set<PermissionId>>> =
  Object.fromEntries(
    LEGACY_ROLES.map((role) => [role, new Set<PermissionId>()]),
  ) as Record<LegacyRole, Set<PermissionId>>;

for (const entry of [
  ...Object.values(OPERATION_TABLE),
  ...Object.values(MCP_TOOL_TABLE),
  ...Object.values(SCANNER_OPERATION_TABLE).map((scanner) => scanner.operation),
]) {
  if (entry.kind === 'protected') {
    for (const role of entry.legacy) {
      entry.permissions.forEach((permission) =>
        PERMISSIONS_BY_ROLE[role].add(permission),
      );
    }
  }
}

// AUT-3137: parts purchase prices and stock values. Sales members with the Teiledienst function get it in
// `memberAccess`; accounting reads them without any write.
for (const role of ['OWNER', 'ADMIN', 'ACCOUNTING'] as const) {
  PERMISSIONS_BY_ROLE[role].add('stock.cost.read');
}

// Booking into a month in closing (AUT-4900). It lifts no lock date and gives no right to a document.
for (const role of ['OWNER', 'ADMIN', 'ACCOUNTING'] as const) {
  PERMISSIONS_BY_ROLE[role].add('finance.closing.post');
}

// Tenant-wide invoice view (AUT-2547); every other role reads only the invoices of its sites.
for (const role of ['OWNER', 'ADMIN', 'ACCOUNTING'] as const) {
  PERMISSIONS_BY_ROLE[role].add('invoice.read.all_sites');
}
PERMISSIONS_BY_ROLE.OWNER.add('views.shared.manage');
PERMISSIONS_BY_ROLE.ADMIN.add('views.shared.manage');
PERMISSIONS_BY_ROLE.OWNER.add('purchase.invoice.skonto_override');
PERMISSIONS_BY_ROLE.ADMIN.add('purchase.invoice.skonto_override');
// Purchase values in the stocktake protocol (AUT-3164); accounting reads them, sales does not.
for (const role of ['OWNER', 'ADMIN', 'ACCOUNTING'] as const) {
  PERMISSIONS_BY_ROLE[role].add('stock.count.value.read');
}
// Supplier bank details: unmasked read and change (AUT-3702).
for (const role of ['OWNER', 'ADMIN', 'ACCOUNTING'] as const) {
  PERMISSIONS_BY_ROLE[role].add('vendor.bank.manage');
}

/** TECH is the strongest role only for a member who holds no other one. */
export function isMechanicOnly(access: EffectiveAccess | null): boolean {
  return access?.role === 'TECH';
}

/**
 * A member who holds only TECH, or nothing, or whose membership is no longer valid (fails closed): the audience
 * of the TECH allowlist.
 */
export function isRestrictedRealtimeAccess(
  access: EffectiveAccess | null,
): boolean {
  return !access || isMechanicOnly(access) || holdsNothing(access);
}

export function legacyAccess(role: LegacyRole | null): EffectiveAccess {
  // A role outside ADR-0013 holds nothing: the member has no domain role.
  const known = role && Object.hasOwn(PERMISSIONS_BY_ROLE, role) ? role : null;
  return {
    role: known,
    permissions: known ? PERMISSIONS_BY_ROLE[known] : new Set<PermissionId>(),
  };
}

/** Access of a session role as it arrives from the request. A role outside ADR-0013 holds nothing. */
export function legacyAccessOfRole(
  role: string | null | undefined,
): EffectiveAccess {
  return legacyAccess(
    LEGACY_ROLES.includes(role as LegacyRole) ? (role as LegacyRole) : null,
  );
}

/** The decision for one operation. The DEMO mask wins over every granted permission. */
export function isOperationAllowed(
  operation: ProtectedOperation,
  access: EffectiveAccess,
  request: OperationRequest,
): boolean {
  if (
    rolesOf(access).includes('DEMO') &&
    !isDemoMutationAllowed(request.method, request.path)
  ) {
    return false;
  }
  const holds = (permission: PermissionId) =>
    access.permissions.has(permission);
  return operation.selectedByInput
    ? operation.permissions.some(holds)
    : operation.permissions.every(holds);
}

/** The request an MCP tool call arrives as. The DEMO mask blocks it, so DEMO members never reach a tool. */
const MCP_REQUEST: OperationRequest = { method: 'POST', path: '/api/mcp' };

/**
 * AUT-2510: the only MCP tools a TECH member may call, each with the permission the member must hold.
 * Everything else stays closed for TECH. One propose tool (no commit) and the own-task read.
 */
export const MCP_TECH_TOOL_PERMISSIONS: Readonly<Record<string, PermissionId>> =
  {
    propose_mechanic_finding: 'mechanic.finding.submit',
    list_workshop_tasks: 'mechanic.queue.read',
  };

/** AUT-2510: TECH reaches only the listed mechanic tools, each with its permission. */
function isTechToolAllowed(tool: string, access: EffectiveAccess): boolean {
  const required = Object.hasOwn(MCP_TECH_TOOL_PERMISSIONS, tool)
    ? MCP_TECH_TOOL_PERMISSIONS[tool]
    : undefined;
  return (
    required !== undefined &&
    Object.hasOwn(MCP_TOOL_TABLE, tool) &&
    access.permissions.has(required)
  );
}

function isOfficeToolAllowed(tool: string, access: EffectiveAccess): boolean {
  const entry = Object.hasOwn(MCP_TOOL_TABLE, tool)
    ? MCP_TOOL_TABLE[tool]
    : undefined;
  if (!entry) {
    return false;
  }
  return entry.kind === 'protected'
    ? isOperationAllowed(entry, access, MCP_REQUEST)
    : isMemberAllowed(entry, access, MCP_REQUEST);
}

/**
 * Whether a member may call an MCP tool through their agent. A tool that is not in the MCP table, or a
 * caller that is not a tenant member (an API key), is refused. With several roles, any one of them may open
 * a tool: TECH through `MCP_TECH_TOOL_PERMISSIONS`, ACCOUNTING none, every other role through its permissions.
 */
export function isMcpToolAllowed(
  tool: string,
  access: EffectiveAccess | null,
): boolean {
  if (!access) {
    return false;
  }
  const roles = rolesOf(access);
  if (roles.length === 0) {
    return isOfficeToolAllowed(tool, access);
  }
  return roles.some((role) => {
    if (role === 'ACCOUNTING') return false;
    if (role === 'TECH') {
      return !roles.includes('DEMO') && isTechToolAllowed(tool, access);
    }
    return isOfficeToolAllowed(tool, access);
  });
}

/**
 * Whether a tenant member may call a route of the operation table. Protected operations follow the
 * permissions. Session routes follow the recorded role set under the
 * DEMO mask; a member without a domain role reaches only the session routes flagged `withoutRole`.
 */
export function isMemberAllowed(
  operation: ProtectedOperation | ClassifiedOperation | ApiKeyOperation,
  access: EffectiveAccess,
  request: OperationRequest,
): boolean {
  if (operation.kind === 'protected') {
    return (
      operation.principals.includes('USER') &&
      isOperationAllowed(operation, access, request)
    );
  }
  // API-key routes never admit a member session (AUT-2421); keeps the matrix in line with ApiKeyAuthGuard.
  if (operation.kind !== 'session') {
    return false;
  }
  if (holdsNothing(access)) {
    return operation.withoutRole === true;
  }
  const roles = rolesOf(access);
  if (
    roles.includes('DEMO') &&
    !isDemoMutationAllowed(request.method, request.path)
  ) {
    return false;
  }
  const { legacy } = operation;
  return !legacy || roles.some((role) => legacy.includes(role));
}

/** AUT-3326: what an admin grants one sales member on top of the role (cash and card only). */
const COLLECT_PAYMENT_PERMISSIONS: readonly PermissionId[] = [
  'invoice.settlement.read',
  'invoice.settlement.record',
];

/** What the member holds on top of the role: payments and Teiledienst prices for sales, dunning approval for accounting. */
export function grantedPermissions(
  member: MemberGrants,
): readonly PermissionId[] {
  if (member.role === 'SALES') {
    return [
      ...(member.can_collect_payment ? COLLECT_PAYMENT_PERMISSIONS : []),
      ...(member.is_parts_clerk ? (['stock.cost.read'] as const) : []),
    ];
  }
  if (member.role === 'ACCOUNTING' && member.can_approve_dunning) {
    return ['finance.dunning.approve'];
  }
  return [];
}

export type MemberGrants = {
  role: LegacyRole;
  can_collect_payment: boolean;
  can_approve_dunning: boolean;
  /** AUT-3137: an active employee of the tenant with the function Teiledienst. */
  is_parts_clerk?: boolean;
};

/** The columns behind `MemberGrants`, without the role. */
export function memberGrantSelect(tenantId: string) {
  return {
    can_collect_payment: true,
    can_approve_dunning: true,
    user: {
      select: {
        employees: {
          where: {
            tenant_id: tenantId,
            is_active: true,
            role: 'PARTS_CLERK',
          },
          select: { id: true },
        },
      },
    },
  } as const;
}

/** AUT-3137: whether a member read with `memberGrantSelect` works at the Teiledienst. */
export function isPartsClerk(member: {
  user?: { employees: readonly unknown[] } | null;
}): boolean {
  return (member.user?.employees.length ?? 0) > 0;
}

/** The access of one role plus the member's own grants for it. */
export function memberAccess(member: MemberGrants): EffectiveAccess {
  const access = legacyAccess(member.role);
  const granted = grantedPermissions(member);
  if (granted.length === 0) return access;
  return {
    role: access.role,
    permissions: new Set([...access.permissions, ...granted]),
  };
}

/** The columns behind a member's effective access. */
export function memberAccessSelect(tenantId: string) {
  return {
    ...memberGrantSelect(tenantId),
    is_owner: true,
    is_demo: true,
    authorization_version: true,
    roleAssignments: {
      where: EVERY_SITE_ASSIGNMENT,
      select: {
        role: {
          select: {
            id: true,
            system_key: true,
            is_active: true,
            version: true,
            permission_ids: true,
          },
        },
      },
    },
  } as const;
}

export type MemberAccessRow = Omit<MemberRoleState, 'roleAssignments'> & {
  can_collect_payment: boolean;
  can_approve_dunning: boolean;
  user?: { employees: readonly unknown[] } | null;
  authorization_version?: number;
  roleAssignments: readonly {
    role: {
      id?: string;
      system_key: string | null;
      is_active: boolean;
      version?: number;
      permission_ids?: readonly string[];
    };
  }[];
};

/**
 * What one assigned role gives the member. A system role is code-managed, so its permissions come from the code
 * and a stored row that a deploy has not refreshed yet changes nothing.
 */
function assignedPermissions(
  role: MemberAccessRow['roleAssignments'][number]['role'],
  member: MemberAccessRow,
): readonly PermissionId[] {
  const key = role.system_key as LegacyRole | null;
  if (!key || !LEGACY_ROLES.includes(key)) {
    return (role.permission_ids ?? []).filter(isPermissionId);
  }
  return [
    ...legacyAccess(key).permissions,
    ...grantedPermissions({
      role: key,
      can_collect_payment: member.can_collect_payment,
      can_approve_dunning: member.can_approve_dunning,
      is_parts_clerk: isPartsClerk(member),
    }),
  ];
}

/**
 * The member's effective access (ADR-0034 §2): the union of the active assigned roles, the member's own grants
 * for them and the OWNER and DEMO baselines. The DEMO mask applies after the union.
 */
export function accessOfMember(member: MemberAccessRow): EffectiveAccess {
  const roles = heldRolesOf(member);
  const active = member.roleAssignments
    .map(({ role }) => role)
    .filter((role) => role.is_active);
  const permissions = new Set<PermissionId>(
    active.flatMap((role) => assignedPermissions(role, member)),
  );
  for (const baseline of roles) {
    if (baseline === 'OWNER' || baseline === 'DEMO') {
      legacyAccess(baseline).permissions.forEach((id) => permissions.add(id));
    }
  }
  return {
    role: roles[0] ?? null,
    roles,
    permissions,
    customPermissions: new Set(
      active
        .filter((role) => !role.system_key)
        .flatMap((role) => assignedPermissions(role, member)),
    ),
    fence: {
      authorizationVersion: member.authorization_version ?? 0,
      isOwner: member.is_owner,
      isDemo: member.is_demo,
      roleVersions: active.map((role) => `${role.id}:${role.version}`).sort(),
    },
  };
}

/** The current access of an active, unexpired membership; `db` lets a caller read inside its own transaction. */
export async function loadMemberAccess(
  db: Pick<Prisma.TransactionClient, 'tenantMember'>,
  principal: MemberPrincipal,
): Promise<EffectiveAccess | null> {
  const member = await db.tenantMember.findFirst({
    where: {
      tenant_id: principal.tenantId,
      is_active: true,
      tenant: { is_active: true },
      user: { firebaseUid: principal.userId },
    },
    select: {
      demo_access_expires_at: true,
      ...memberAccessSelect(principal.tenantId),
    },
  });
  return member && isMembershipCurrentlyValid(member)
    ? accessOfMember(member)
    : null;
}

/**
 * The member's access at each site with an assignment of its own: the assignments without a site plus that
 * site's (AUT-4917). Only sites with an active membership appear; an assignment never creates one.
 */
export async function loadSiteAccess(
  db: Pick<Prisma.TransactionClient, 'tenantMember'>,
  principal: MemberPrincipal,
): Promise<ReadonlyMap<string, EffectiveAccess>> {
  const { tenantId } = principal;
  const columns = memberAccessSelect(tenantId);
  const member = await db.tenantMember.findFirst({
    where: {
      tenant_id: tenantId,
      is_active: true,
      tenant: { is_active: true },
      user: { firebaseUid: principal.userId },
    },
    select: {
      ...columns,
      demo_access_expires_at: true,
      user: {
        select: {
          ...columns.user.select,
          siteMemberships: {
            where: {
              tenant_id: tenantId,
              is_active: true,
              site: { is_active: true },
            },
            select: { site_id: true },
          },
        },
      },
      roleAssignments: {
        select: { ...columns.roleAssignments.select, site_id: true },
      },
    },
  });
  const sites = new Map<string, EffectiveAccess>();
  if (!member || !isMembershipCurrentlyValid(member)) return sites;
  for (const { site_id: siteId } of member.user?.siteMemberships ?? []) {
    if (!member.roleAssignments.some((a) => a.site_id === siteId)) continue;
    const roleAssignments = member.roleAssignments.filter(
      (a) => !a.site_id || a.site_id === siteId,
    );
    sites.set(siteId, accessOfMember({ ...member, roleAssignments }));
  }
  return sites;
}

export type MemberPrincipal = { userId: string; tenantId: string };

/**
 * Resolves the active tenant membership from the database. The result is kept for the request it was
 * resolved for (`scope`, a request or MCP call object) and never across requests. Nothing is read from claims.
 */
@Injectable()
export class PermissionResolver {
  private readonly snapshots = new WeakMap<
    object,
    Promise<EffectiveAccess | null>
  >();

  constructor(
    @Inject(forwardRef(() => PrismaService))
    private readonly prisma: PrismaService,
  ) {}

  /** The verified session object is shared by guards and services for one HTTP request. */
  resolveUser(
    user: AuthenticatedUser | undefined,
  ): Promise<EffectiveAccess | null> {
    if (
      !user?.tenantId ||
      isApiKeyPrincipal(user) ||
      ('servicePrincipal' in user && user.servicePrincipal)
    ) {
      return Promise.resolve(null);
    }
    return this.resolve(user, { userId: user.userId, tenantId: user.tenantId });
  }

  /** The member's access per site with an assignment of its own; empty for everyone without one. */
  resolveSiteAccess(
    user: AuthenticatedUser,
  ): Promise<ReadonlyMap<string, EffectiveAccess>> {
    return user.tenantId
      ? loadSiteAccess(this.prisma, {
          userId: user.userId,
          tenantId: user.tenantId,
        })
      : Promise.resolve(new Map<string, EffectiveAccess>());
  }

  /** The member's current role and permissions, read fresh from the database (a long-lived socket must not cache them). */
  resolveMemberAccess(
    tenantId: string,
    userId: string,
  ): Promise<EffectiveAccess | null> {
    return this.load({ tenantId, userId });
  }

  /** Recheck a projection's recipients in one query, independently of socket age. */
  async resolveRecipients(
    tenantId: string,
    userIds: readonly string[],
    permission: PermissionId,
  ): Promise<ReadonlySet<string>> {
    const members = await this.prisma.tenantMember.findMany({
      where: {
        tenant_id: tenantId,
        is_active: true,
        tenant: { is_active: true },
        user: { firebaseUid: { in: [...userIds] } },
      },
      select: {
        ...memberAccessSelect(tenantId),
        demo_access_expires_at: true,
        user: {
          select: {
            ...memberGrantSelect(tenantId).user.select,
            firebaseUid: true,
          },
        },
      },
    });
    const eligible = new Set<string>();
    for (const member of members) {
      const { firebaseUid } = member.user;
      if (
        firebaseUid &&
        isMembershipCurrentlyValid(member) &&
        accessOfMember(member).permissions.has(permission)
      ) {
        eligible.add(firebaseUid);
      }
    }
    return eligible;
  }

  resolve(
    scope: object,
    principal: MemberPrincipal,
  ): Promise<EffectiveAccess | null> {
    const cached = this.snapshots.get(scope);
    if (cached) {
      return cached;
    }
    const snapshot = this.load(principal);
    this.snapshots.set(scope, snapshot);
    return snapshot;
  }

  private load(principal: MemberPrincipal): Promise<EffectiveAccess | null> {
    return loadMemberAccess(this.prisma, principal);
  }
}
