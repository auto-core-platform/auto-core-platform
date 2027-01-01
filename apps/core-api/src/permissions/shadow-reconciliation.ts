/**
 * AUT-868 / ADR-0034 "QA reconciliation before phase 3": compares the legacy adapter with the shadow resolver for
 * every membership. Reads only; `scripts/reconcile-shadow-roles.ts` runs it on a read-only connection.
 */
import type { Prisma, TenantMemberRole } from '@prisma/client';
import { isMembershipCurrentlyValid } from '../auth/membership-validity.js';
import { MCP_TOOL_TABLE, OPERATION_TABLE } from './operation-table.js';
import { SCANNER_OPERATION_TABLE } from './operation-table.scanner.js';
import type { LegacyRole } from './operation-types.js';
import {
  isMcpToolAllowed,
  isMemberAllowed,
  isPartsClerk,
  memberAccess,
  memberGrantSelect,
  type EffectiveAccess,
} from './permission-resolver.js';
import { isScannerOperationAllowed } from './scanner-permission.js';
import {
  resolveShadowAccess,
  shadowStateOfLegacyRole,
  type ShadowAccess,
} from './shadow-roles.js';

export type ReconciliationDb = Pick<
  Prisma.TransactionClient,
  'tenant' | 'tenantMember'
>;

/** One operation decision, evaluated the same way for both sides. */
export type OperationCheck = {
  name: string;
  allows: (access: EffectiveAccess) => boolean;
};

type Route = { id: string; method: string; path: string };

function routeChecks(routes: readonly Route[]): OperationCheck[] {
  return routes.flatMap((route) => {
    const operation = OPERATION_TABLE[route.id];
    if (!operation) return [];
    const request = {
      method: route.method,
      path: route.path.replace(/:[A-Za-z0-9_]+/g, 'sample'),
    };
    return [
      {
        name: route.id,
        allows: (access: EffectiveAccess) =>
          isMemberAllowed(operation, access, request),
      },
    ];
  });
}

/** Every registered route, MCP tool and scanner operation as a member decision. */
export function operationChecks(
  routes: readonly Route[],
  mcpTools: readonly string[] = Object.keys(MCP_TOOL_TABLE),
): OperationCheck[] {
  const scanner = Object.keys(
    SCANNER_OPERATION_TABLE,
  ) as (keyof typeof SCANNER_OPERATION_TABLE)[];
  return [
    ...routeChecks(routes),
    ...mcpTools.map((tool) => ({
      name: `mcp:${tool}`,
      allows: (access: EffectiveAccess) => isMcpToolAllowed(tool, access),
    })),
    ...scanner.map((operation) => ({
      name: `scanner:${operation}`,
      allows: (access: EffectiveAccess) =>
        isScannerOperationAllowed(operation, access),
    })),
  ];
}

type Difference<T> = { legacy: T; shadow: T };

export type Discrepancy = {
  tenantId: string;
  memberId: string;
  role: TenantMemberRole;
  isActive: boolean;
  isExpired: boolean;
  flags?: Difference<{ isOwner: boolean; isDemo: boolean }>;
  assignments?: Difference<readonly string[]>;
  permissions?: { legacyOnly: string[]; shadowOnly: string[] };
  operations?: { name: string; legacy: boolean; shadow: boolean }[];
};

export type ReconciliationCounts = {
  tenants: number;
  /** All memberships in the database; `compared` must equal it. */
  members: number;
  compared: number;
  inactive: number;
  expired: number;
  /** Compared members that hold no access on either side. */
  noAccess: number;
  byRole: Partial<Record<TenantMemberRole, number>>;
  operations: number;
};

export type Reconciliation = {
  scope: string;
  counts: ReconciliationCounts;
  /** Memberships the shadow resolver could not read. */
  skipped: string[];
  discrepancies: Discrepancy[];
};

function memberSelect(tenantId: string) {
  return {
    id: true,
    role: true,
    is_active: true,
    is_owner: true,
    is_demo: true,
    demo_access_expires_at: true,
    ...memberGrantSelect(tenantId),
    roleAssignments: {
      select: {
        role_id: true,
        role: { select: { system_key: true, is_active: true } },
      },
    },
  } as const;
}

type Member = Prisma.TenantMemberGetPayload<{
  select: ReturnType<typeof memberSelect>;
}>;

/** Every stored assignment, also of inactive members; a custom or archived role never matches the legacy role. */
function storedAssignments(member: Member): string[] {
  return member.roleAssignments
    .map(({ role_id, role }) => {
      const key = role.system_key ?? `custom:${role_id}`;
      return role.is_active ? key : `${key} (archived)`;
    })
    .sort();
}

/** The legacy role the shadow data stands for; drives the DEMO mask and the role-bound rules. */
function shadowRoleOf(shadow: ShadowAccess): LegacyRole | null {
  if (shadow.isDemo) return 'DEMO';
  if (shadow.isOwner) return 'OWNER';
  return shadow.roleKeys.length === 1
    ? (shadow.roleKeys[0] as LegacyRole)
    : null;
}

function storedStateDifferences(
  member: Member,
): Pick<Discrepancy, 'flags' | 'assignments'> {
  const expected = shadowStateOfLegacyRole(member.role);
  const differences: Pick<Discrepancy, 'flags' | 'assignments'> = {};
  if (
    member.is_owner !== expected.isOwner ||
    member.is_demo !== expected.isDemo
  ) {
    differences.flags = {
      legacy: { isOwner: expected.isOwner, isDemo: expected.isDemo },
      shadow: { isOwner: member.is_owner, isDemo: member.is_demo },
    };
  }
  const assigned = storedAssignments(member);
  const wanted = [...expected.roleKeys].sort();
  if (assigned.join() !== wanted.join()) {
    differences.assignments = { legacy: wanted, shadow: assigned };
  }
  return differences;
}

function accessDifferences(
  legacy: EffectiveAccess | null,
  shadow: EffectiveAccess | null,
  operations: readonly OperationCheck[],
): Pick<Discrepancy, 'permissions' | 'operations'> {
  const differences: Pick<Discrepancy, 'permissions' | 'operations'> = {};
  const held = (access: EffectiveAccess | null) => [
    ...(access?.permissions ?? []),
  ];
  const legacyOnly = held(legacy).filter((id) => !shadow?.permissions.has(id));
  const shadowOnly = held(shadow).filter((id) => !legacy?.permissions.has(id));
  if (legacyOnly.length + shadowOnly.length > 0) {
    differences.permissions = {
      legacyOnly: legacyOnly.sort(),
      shadowOnly: shadowOnly.sort(),
    };
  }
  const decisions = operations
    .map(({ name, allows }) => ({
      name,
      legacy: legacy !== null && allows(legacy),
      shadow: shadow !== null && allows(shadow),
    }))
    .filter((decision) => decision.legacy !== decision.shadow);
  if (decisions.length > 0) differences.operations = decisions;
  return differences;
}

type AccessPair = {
  isExpired: boolean;
  legacy: EffectiveAccess | null;
  shadow: EffectiveAccess | null;
};

/** Both sides in the same context: an expired membership holds nothing, and legacy gives an inactive one nothing. */
function accessPair(member: Member, resolved: ShadowAccess): AccessPair {
  if (!isMembershipCurrentlyValid(member)) {
    return { isExpired: true, legacy: null, shadow: null };
  }
  const shadow = {
    role: shadowRoleOf(resolved),
    permissions: resolved.permissions,
  };
  if (member.is_active) {
    const legacy = memberAccess({
      ...member,
      is_parts_clerk: isPartsClerk(member),
    });
    return { isExpired: false, legacy, shadow };
  }
  // The resolver drops an inactive member's access itself, so keep whatever it still returns.
  return {
    isExpired: false,
    legacy: null,
    shadow: shadow.permissions.size > 0 ? shadow : null,
  };
}

function holdsNothing(access: EffectiveAccess | null): boolean {
  return !access || access.permissions.size === 0;
}

function countMember(
  counts: ReconciliationCounts,
  member: Member,
  { isExpired, legacy, shadow }: AccessPair,
): void {
  counts.compared += 1;
  counts.byRole[member.role] = (counts.byRole[member.role] ?? 0) + 1;
  counts.inactive += Number(!member.is_active);
  counts.expired += Number(isExpired);
  counts.noAccess += Number(holdsNothing(legacy) && holdsNothing(shadow));
}

async function compareMember(
  db: ReconciliationDb,
  tenantId: string,
  member: Member,
  operations: readonly OperationCheck[],
  result: Reconciliation,
): Promise<void> {
  const resolved = await resolveShadowAccess(db, tenantId, member.id);
  if (!resolved) {
    result.skipped.push(member.id);
    return;
  }
  const pair = accessPair(member, resolved);
  countMember(result.counts, member, pair);

  const differences = {
    ...storedStateDifferences(member),
    ...accessDifferences(pair.legacy, pair.shadow, operations),
  };
  if (Object.keys(differences).length > 0) {
    result.discrepancies.push({
      tenantId,
      memberId: member.id,
      role: member.role,
      isActive: member.is_active,
      isExpired: pair.isExpired,
      ...differences,
    });
  }
}

async function compareTenant(
  db: ReconciliationDb,
  tenantId: string,
  batchSize: number,
  operations: readonly OperationCheck[],
  result: Reconciliation,
): Promise<void> {
  let after: string | undefined;
  for (;;) {
    const members = await db.tenantMember.findMany({
      where: { tenant_id: tenantId, id: { gt: after } },
      select: memberSelect(tenantId),
      orderBy: { id: 'asc' },
      take: batchSize,
    });
    for (const member of members) {
      await compareMember(db, tenantId, member, operations, result);
    }
    if (members.length < batchSize) return;
    after = members[members.length - 1].id;
  }
}

export type ReconciliationOptions = {
  operations: readonly OperationCheck[];
  /** Limits the comparison to one tenant; the gate report covers all. */
  tenantId?: string;
  batchSize?: number;
};

/** Compares all memberships, tenant by tenant in batches. Run it in one snapshot so the counts agree. */
export async function reconcileShadowRoles(
  db: ReconciliationDb,
  { operations, tenantId, batchSize = 500 }: ReconciliationOptions,
): Promise<Reconciliation> {
  const result: Reconciliation = {
    scope: tenantId ?? 'all tenants',
    counts: {
      tenants: 0,
      members: await db.tenantMember.count({
        where: { tenant_id: tenantId },
      }),
      compared: 0,
      inactive: 0,
      expired: 0,
      noAccess: 0,
      byRole: {},
      operations: operations.length,
    },
    skipped: [],
    discrepancies: [],
  };
  const tenants = await db.tenant.findMany({
    where: { id: tenantId },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  for (const tenant of tenants) {
    result.counts.tenants += 1;
    await compareTenant(db, tenant.id, batchSize, operations, result);
  }
  return result;
}
