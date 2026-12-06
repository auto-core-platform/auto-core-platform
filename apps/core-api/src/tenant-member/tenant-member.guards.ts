import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { TenantMemberRole } from '@prisma/client';

export const TENANT_MEMBER_ERROR_CODES = {
  SELF_CHANGE_FORBIDDEN: 'TENANT_MEMBER_SELF_CHANGE_FORBIDDEN',
  OWNER_ONLY: 'TENANT_MEMBER_OWNER_ONLY',
  LAST_ADMIN: 'TENANT_MEMBER_LAST_ADMIN',
  LAST_OWNER: 'TENANT_MEMBER_LAST_OWNER',
} as const;

export interface MembershipTarget {
  /** Firebase UID of the member: the same identity as `TenantMemberCaller.userId`. */
  userId: string;
  role: TenantMemberRole;
  isActive: boolean;
}

export interface MembershipChangeRequest {
  role?: TenantMemberRole;
  isActive?: boolean;
  /** True for DELETE: the membership disappears. */
  remove?: boolean;
}

export interface TenantMemberCaller {
  /** Firebase UID (`AuthenticatedUser.userId`), not the database user id. */
  userId: string;
  role: string;
}

/** Counts of other active members, queried only when a guard needs them. */
export interface OtherActiveCounts {
  owners: () => Promise<number>;
  privileged: () => Promise<number>;
}

function nextRole(target: MembershipTarget, change: MembershipChangeRequest) {
  return change.role ?? target.role;
}

function nextActive(target: MembershipTarget, change: MembershipChangeRequest) {
  return change.isActive ?? target.isActive;
}

/** True when the change takes the member out of the active-OWNER pool. */
function dropsOwner(target: MembershipTarget, change: MembershipChangeRequest) {
  if (target.role !== 'OWNER' || !target.isActive) return false;
  return (
    change.remove === true ||
    nextRole(target, change) !== 'OWNER' ||
    !nextActive(target, change)
  );
}

/** True when the change takes the member out of the active OWNER/ADMIN pool. */
function dropsPrivileged(
  target: MembershipTarget,
  change: MembershipChangeRequest,
) {
  if (!['OWNER', 'ADMIN'].includes(target.role) || !target.isActive) {
    return false;
  }
  const role = nextRole(target, change);
  return (
    change.remove === true ||
    !['OWNER', 'ADMIN'].includes(role) ||
    !nextActive(target, change)
  );
}

function changesStatus(
  target: MembershipTarget,
  change: MembershipChangeRequest,
) {
  return (
    change.remove === true ||
    nextRole(target, change) !== target.role ||
    nextActive(target, change) !== target.isActive
  );
}

/** Only an OWNER may grant OWNER (new or via invite) in the first place. */
export function assertOwnerGrantAllowed(
  caller: TenantMemberCaller,
  role: TenantMemberRole | undefined,
): void {
  if (role === 'OWNER' && caller.role !== 'OWNER') {
    throw new ForbiddenException({
      code: TENANT_MEMBER_ERROR_CODES.OWNER_ONLY,
      message: 'Only an owner can grant or revoke the owner role.',
    });
  }
}

/**
 * Self-lockout, owner escalation and last-admin protection for membership
 * changes (PATCH, DELETE and re-invite of an existing member).
 */
export async function assertMembershipChangeAllowed(
  caller: TenantMemberCaller,
  target: MembershipTarget,
  change: MembershipChangeRequest,
  others: OtherActiveCounts,
): Promise<void> {
  if (!changesStatus(target, change)) return;

  if (caller.userId === target.userId) {
    throw new ForbiddenException({
      code: TENANT_MEMBER_ERROR_CODES.SELF_CHANGE_FORBIDDEN,
      message: 'You cannot change your own role or deactivate yourself.',
    });
  }

  assertOwnerGrantAllowed(caller, change.role);
  if (target.role === 'OWNER' && caller.role !== 'OWNER') {
    assertOwnerGrantAllowed(caller, 'OWNER');
  }

  if (dropsOwner(target, change) && (await others.owners()) === 0) {
    throw new ConflictException({
      code: TENANT_MEMBER_ERROR_CODES.LAST_OWNER,
      message: 'The last active owner cannot be changed or removed.',
    });
  }
  if (dropsPrivileged(target, change) && (await others.privileged()) === 0) {
    throw new ConflictException({
      code: TENANT_MEMBER_ERROR_CODES.LAST_ADMIN,
      message: 'The last active admin cannot be changed or removed.',
    });
  }
}
