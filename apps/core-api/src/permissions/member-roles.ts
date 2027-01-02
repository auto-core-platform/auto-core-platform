/**
 * ADR-0034 rollout 3: the roles a member holds, read from the OWNER and DEMO flags and the active role
 * assignments. This is the only source of a member's roles; the legacy `TenantMember.role` column is not read.
 */
import type { Prisma } from '@prisma/client';
import type { LegacyRole } from './operation-types.js';

/**
 * The assignments that count without naming a site (AUT-4917). One bound to a site counts only where
 * `PermissionGuard` admits the request for that site, so every other reader selects with this.
 */
export const EVERY_SITE_ASSIGNMENT = { site_id: null } as const;

/** The columns behind a member's roles. */
export const MEMBER_ROLE_SELECT = {
  is_owner: true,
  is_demo: true,
  roleAssignments: {
    where: EVERY_SITE_ASSIGNMENT,
    select: { role: { select: { system_key: true, is_active: true } } },
  },
} as const;

export type MemberRoleState = {
  is_owner: boolean;
  is_demo: boolean;
  roleAssignments: readonly {
    role: { system_key: string | null; is_active: boolean };
  }[];
};

/**
 * DEMO first, because its mask always wins. TECH last, because its restrictions apply only to a member who
 * holds nothing else.
 */
const ROLE_PRECEDENCE: readonly LegacyRole[] = [
  'DEMO',
  'OWNER',
  'ADMIN',
  'SALES',
  'ACCOUNTING',
  'TECH',
];

/** Every role name the member holds, strongest first. A custom role has none. */
export function heldRolesOf(member: MemberRoleState): LegacyRole[] {
  const held = new Set<string | null>(
    member.roleAssignments
      .filter(({ role }) => role.is_active)
      .map(({ role }) => role.system_key),
  );
  if (member.is_owner) held.add('OWNER');
  if (member.is_demo) held.add('DEMO');
  return ROLE_PRECEDENCE.filter((role) => held.has(role));
}

/** The one role a session, a token claim or a role check by name sees; null for a member without any. */
export function primaryRoleOf(member: MemberRoleState): LegacyRole | null {
  return heldRolesOf(member)[0] ?? null;
}

/** Members who hold any of the roles. A DEMO member counts only when DEMO is asked for. */
export function memberRoleWhere(
  roles: readonly LegacyRole[],
): Prisma.TenantMemberWhereInput {
  const systemKeys = roles.filter(
    (role) => role !== 'OWNER' && role !== 'DEMO',
  );
  const any: Prisma.TenantMemberWhereInput[] = [];
  if (roles.includes('OWNER')) any.push({ is_owner: true });
  if (roles.includes('DEMO')) any.push({ is_demo: true });
  if (systemKeys.length > 0) {
    any.push({
      roleAssignments: {
        some: {
          ...EVERY_SITE_ASSIGNMENT,
          role: { system_key: { in: systemKeys }, is_active: true },
        },
      },
    });
  }
  return {
    AND: [{ OR: any }, ...(roles.includes('DEMO') ? [] : [{ is_demo: false }])],
  };
}
