import type { Prisma } from '@prisma/client';
import type { InvitationStatus } from './tenant-member.invitation-status.js';

export type TenantMemberListRecord = Prisma.TenantMemberGetPayload<{
  include: { user: true };
}>;

/** For the member list: one entry per role, whatever the number of sites it is assigned at. */
export function assignedRolesOf(
  assignments: readonly {
    role: { id: string; name: string; system_key: string | null };
  }[] = [],
) {
  const byId = new Map(assignments.map(({ role }) => [role.id, role]));
  return [...byId.values()].map((role) => ({
    name: role.name,
    systemKey: role.system_key,
  }));
}

export function mapTenantMember(
  membership: TenantMemberListRecord,
  invitationStatus: InvitationStatus | null = null,
) {
  return {
    id: membership.id,
    tenantId: membership.tenant_id,
    userId: membership.user_id,
    email: membership.user.email,
    firstName: membership.user.firstName,
    lastName: membership.user.lastName,
    role: membership.role,
    isActive: membership.is_active,
    canCollectPayment: membership.can_collect_payment,
    canApproveDunning: membership.can_approve_dunning,
    invitationStatus,
    createdAt: membership.createdAt,
    updatedAt: membership.updatedAt,
  };
}
