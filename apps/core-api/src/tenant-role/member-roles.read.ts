import type { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import type { MemberRolesResponseDto } from './dto/tenant-role.dto.js';
import { recordRoleAudit } from './tenant-role.audit.js';
import { roleNotFound } from './tenant-role.errors.js';

/** The member's assignments at every site, unlike the resolver's reads. */
export async function readMemberRoles(
  db: Pick<Prisma.TransactionClient, 'tenantMember'>,
  tenantId: string,
  memberId: string,
): Promise<MemberRolesResponseDto> {
  const member = await db.tenantMember.findFirst({
    where: { id: memberId, tenant_id: tenantId },
    select: {
      authorization_version: true,
      roleAssignments: {
        orderBy: [{ role_id: 'asc' }, { site_id: 'asc' }],
        select: {
          site_id: true,
          role: {
            select: { id: true, name: true, system_key: true, version: true },
          },
        },
      },
    },
  });
  if (!member) throw roleNotFound();
  return {
    memberId,
    authorizationVersion: member.authorization_version,
    assignments: member.roleAssignments.map(({ role, site_id }) => ({
      roleId: role.id,
      name: role.name,
      systemKey: role.system_key,
      roleVersion: role.version,
      siteId: site_id,
    })),
  };
}

function assignmentSnapshot(roles: MemberRolesResponseDto) {
  return {
    authorization_version: roles.authorizationVersion,
    assignments: roles.assignments.map((a) => ({
      role_id: a.roleId,
      role_name: a.name,
      role_version: a.roleVersion,
      site_id: a.siteId,
    })),
  };
}

const heldKeys = (roles: MemberRolesResponseDto) =>
  roles.assignments
    .map((a) => `${a.roleId}|${a.siteId ?? ''}`)
    .sort()
    .join();

/** One history row with the role set before and after, only when the set changed. */
export async function recordMemberRolesAudit(
  tx: Pick<Prisma.TransactionClient, 'auditLog'>,
  user: AuthenticatedUser | undefined,
  before: MemberRolesResponseDto,
  after: MemberRolesResponseDto,
): Promise<void> {
  if (heldKeys(before) === heldKeys(after)) return;
  await recordRoleAudit(tx, {
    user,
    model: 'TenantMemberRoleAssignment',
    entityId: after.memberId,
    before: assignmentSnapshot(before),
    after: assignmentSnapshot(after),
  });
}
