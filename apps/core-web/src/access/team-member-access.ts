import type { TenantMember, TenantMemberRole } from '@/api/tenant-members'

export const TEAM_ROLE_OPTIONS = ['OWNER', 'ADMIN', 'TECH', 'SALES', 'ACCOUNTING'] as const

export type TeamMemberLockReason = 'self' | 'ownerOnly' | null

export type TeamMemberAccess = {
  lockReason: TeamMemberLockReason
  /** Role select and deactivate button are disabled. */
  locked: boolean
}

/** Accounts are matched by e-mail, case-insensitive: the web knows no user id of the signed-in person. */
export function isOwnAccount(memberEmail: string, callerEmail: string | null | undefined): boolean {
  return !!callerEmail && callerEmail.toLowerCase() === memberEmail.toLowerCase()
}

/** Mirrors the API guards: no self-change, and only an owner may touch an owner. */
export function getTeamMemberAccess(
  member: Pick<TenantMember, 'email' | 'role'>,
  caller: { email: string | null | undefined; role: string | undefined },
): TeamMemberAccess {
  const isSelf = isOwnAccount(member.email, caller.email)
  const lockReason: TeamMemberLockReason = isSelf
    ? 'self'
    : member.role === 'OWNER' && caller.role !== 'OWNER'
      ? 'ownerOnly'
      : null
  return { lockReason, locked: lockReason !== null }
}

/** OWNER can only be picked by an owner; the member's current role always stays visible. */
export function getSelectableRoles(
  callerRole: string | undefined,
  currentRole?: TenantMemberRole,
): TenantMemberRole[] {
  return TEAM_ROLE_OPTIONS.filter((role) => role !== 'OWNER' || callerRole === 'OWNER' || currentRole === 'OWNER')
}

export function getDisplayName(member: Pick<TenantMember, 'firstName' | 'lastName' | 'email'>) {
  const fullName = [member.firstName, member.lastName].filter(Boolean).join(' ').trim()
  return fullName || member.email
}

/** True for the team role that can use the mechanic queue (TECH). */
export function isMechanicAccountRole(role: string): boolean {
  return role === 'TECH'
}

/** True for the team role an admin may additionally grant "collect payments" (SALES, AUT-3326). */
export function canBeGrantedPayments(role: string): boolean {
  return role === 'SALES'
}

/** True for the team role an admin may additionally let approve dunning notices (ACCOUNTING, AUT-1085). */
export function canBeGrantedDunningApproval(role: string): boolean {
  return role === 'ACCOUNTING'
}

/** True when deactivating/locking this active member would leave no active OWNER or no active OWNER/ADMIN. */
export function isLastPrivilegedMember(
  linkedMember: Pick<TenantMember, 'userId' | 'role' | 'isActive'>,
  members: readonly Pick<TenantMember, 'userId' | 'role' | 'isActive'>[],
): boolean {
  if (!linkedMember.isActive) return false
  if (linkedMember.role === 'OWNER') {
    const otherOwners = members.filter(
      (member) => member.isActive && member.role === 'OWNER' && member.userId !== linkedMember.userId,
    )
    if (otherOwners.length === 0) return true
  }
  if (linkedMember.role === 'OWNER' || linkedMember.role === 'ADMIN') {
    const otherPrivileged = members.filter(
      (member) =>
        member.isActive &&
        (member.role === 'OWNER' || member.role === 'ADMIN') &&
        member.userId !== linkedMember.userId,
    )
    if (otherPrivileged.length === 0) return true
  }
  return false
}
