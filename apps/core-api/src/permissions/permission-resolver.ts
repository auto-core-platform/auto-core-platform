import { Inject, Injectable, forwardRef } from '@nestjs/common';
import { isMembershipCurrentlyValid } from '../auth/membership-validity.js';
import {
  isApiKeyPrincipal,
  type AuthenticatedUser,
} from '../auth/types/authenticated-user.js';
import { isDemoMutationAllowed } from '../landing-demo-access/demo-role-restrictions.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PermissionId } from './permission-catalogue.js';
import { MCP_TOOL_TABLE, OPERATION_TABLE } from './operation-table.js';
import { SCANNER_OPERATION_TABLE } from './operation-table.scanner.js';
import type {
  ApiKeyOperation,
  ClassifiedOperation,
  LegacyRole,
  ProtectedOperation,
} from './operation-types.js';

/** A tenant member's effective access. `role` is null for a member who holds no domain role. */
export type EffectiveAccess = {
  role: LegacyRole | null;
  permissions: ReadonlySet<PermissionId>;
};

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
 * Legacy adapter: a role holds every permission that a protected operation grants it in the 1a table.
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

/** A TECH member, or a socket whose membership is no longer valid (fails closed): the audience of the TECH allowlist. */
export function isRestrictedRealtimeAccess(
  access: EffectiveAccess | null,
): boolean {
  return !access || access.role === 'TECH';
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
    access.role === 'DEMO' &&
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

/**
 * Whether a member may call an MCP tool through their agent. A tool that is not in the MCP table, or a
 * caller that is not a tenant member (an API key), is refused. TECH follows `MCP_TECH_TOOL_PERMISSIONS` only.
 */
export function isMcpToolAllowed(
  tool: string,
  access: EffectiveAccess | null,
): boolean {
  if (access?.role === 'TECH') {
    const required = Object.hasOwn(MCP_TECH_TOOL_PERMISSIONS, tool)
      ? MCP_TECH_TOOL_PERMISSIONS[tool]
      : undefined;
    return (
      required !== undefined &&
      Object.hasOwn(MCP_TOOL_TABLE, tool) &&
      access.permissions.has(required)
    );
  }
  const entry = Object.hasOwn(MCP_TOOL_TABLE, tool)
    ? MCP_TOOL_TABLE[tool]
    : undefined;
  if (!access || !entry || access.role === 'ACCOUNTING') {
    return false;
  }
  return entry.kind === 'protected'
    ? isOperationAllowed(entry, access, MCP_REQUEST)
    : isMemberAllowed(entry, access, MCP_REQUEST);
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
  if (access.role === null) {
    return operation.withoutRole === true;
  }
  if (
    access.role === 'DEMO' &&
    !isDemoMutationAllowed(request.method, request.path)
  ) {
    return false;
  }
  return !operation.legacy || operation.legacy.includes(access.role);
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

/** The member's effective access: the role, plus the member's own grants. */
export function memberAccess(member: MemberGrants): EffectiveAccess {
  const access = legacyAccess(member.role);
  const granted = grantedPermissions(member);
  if (granted.length === 0) return access;
  return {
    role: access.role,
    permissions: new Set([...access.permissions, ...granted]),
  };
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
        user: { firebaseUid: { in: [...userIds] } },
      },
      select: {
        role: true,
        can_collect_payment: true,
        can_approve_dunning: true,
        demo_access_expires_at: true,
        user: { select: { firebaseUid: true } },
      },
    });
    const eligible = new Set<string>();
    for (const member of members) {
      const { firebaseUid } = member.user;
      if (
        firebaseUid &&
        isMembershipCurrentlyValid(member) &&
        memberAccess(member).permissions.has(permission)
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

  private async load(
    principal: MemberPrincipal,
  ): Promise<EffectiveAccess | null> {
    const member = await this.prisma.tenantMember.findFirst({
      where: {
        tenant_id: principal.tenantId,
        is_active: true,
        user: { firebaseUid: principal.userId },
      },
      select: {
        role: true,
        demo_access_expires_at: true,
        ...memberGrantSelect(principal.tenantId),
      },
    });
    return member && isMembershipCurrentlyValid(member)
      ? memberAccess({
          ...member,
          is_parts_clerk: isPartsClerk(member),
        })
      : null;
  }
}
