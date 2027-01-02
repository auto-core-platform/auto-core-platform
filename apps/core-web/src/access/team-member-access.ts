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

/** With assigned roles known, the stored column does not count: it says TECH for custom-only members. */
export function holdsMechanicRole(member: Pick<TenantMember, 'role' | 'assignedRoles'>): boolean {
  if (!member.assignedRoles) return isMechanicAccountRole(member.role)
  return member.assignedRoles.some((role) => role.systemKey === 'TECH')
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

/** True for the owner: exempt from the site-role rule, and shown beside the assigned roles. */
export function isOwnerMember(member: Pick<TenantMember, 'role'>): boolean {
  return member.role === 'OWNER'
}

/** The flags on top of the assigned roles that the role column carries (ADR-0034 §3). */
export function memberFlagRole(member: Pick<TenantMember, 'role'>) {
  return member.role === 'OWNER' || member.role === 'DEMO' ? member.role : null
}

/** AUT-870: a granting system role may be one of several, beside a stronger one. */
export function holdsPaymentRole(member: Pick<TenantMember, 'role' | 'assignedRoles'>): boolean {
  return canBeGrantedPayments(member.role) || Boolean(member.assignedRoles?.some((role) => role.systemKey === 'SALES'))
}

export function holdsDunningRole(member: Pick<TenantMember, 'role' | 'assignedRoles'>): boolean {
  return (
    canBeGrantedDunningApproval(member.role) ||
    Boolean(member.assignedRoles?.some((role) => role.systemKey === 'ACCOUNTING'))
  )
}
