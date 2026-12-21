import type { Employee } from '@/api/employees'
import type { TenantMember } from '@/api/tenant-members'

export type EmployeeLoginAccessContext = {
  canManageMembers: boolean
  currentUserEmail?: string | null
  currentUserRole?: string
  members?: TenantMember[]
}

export type EmployeeLoginLockState =
  | { kind: 'none' }
  | { kind: 'already_locked'; email: string | null }
  | { kind: 'no_permission'; email: string | null }
  | { kind: 'blocked'; reason: 'self' | 'ownerOnly' | 'lastAdmin'; email: string | null }
  | { kind: 'allowed'; email: string | null }

export type EmployeeLoginUnlockState =
  | { kind: 'none' }
  | { kind: 'no_permission'; email: string | null }
  | { kind: 'allowed'; email: string | null }

function isLastPrivilegedMember(linkedMember: TenantMember, members: TenantMember[]): boolean {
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

export function getEmployeeLoginLockState(
  employee: Pick<Employee, 'userId' | 'userEmail' | 'loginActive'>,
  access?: EmployeeLoginAccessContext,
): EmployeeLoginLockState {
  if (!employee.userId) return { kind: 'none' }

  const linkedMember = access?.members?.find((member) => member.userId === employee.userId)
  const email = employee.userEmail ?? linkedMember?.email ?? null
  const isMemberActive = employee.loginActive ?? linkedMember?.isActive ?? true

  if (!isMemberActive) {
    return { kind: 'already_locked', email }
  }
  if (!access?.canManageMembers) {
    return { kind: 'no_permission', email }
  }

  const isSelf = Boolean(
    access.currentUserEmail && email && access.currentUserEmail.toLowerCase() === email.toLowerCase(),
  )
  if (isSelf) {
    return { kind: 'blocked', reason: 'self', email }
  }

  if (linkedMember?.role === 'OWNER' && access.currentUserRole !== 'OWNER') {
    return { kind: 'blocked', reason: 'ownerOnly', email }
  }

  if (linkedMember && access.members && isLastPrivilegedMember(linkedMember, access.members)) {
    return { kind: 'blocked', reason: 'lastAdmin', email }
  }

  return { kind: 'allowed', email }
}

export function getEmployeeLoginUnlockState(
  employee: Pick<Employee, 'userId' | 'userEmail' | 'loginActive'>,
  access?: Pick<EmployeeLoginAccessContext, 'canManageMembers'>,
): EmployeeLoginUnlockState {
  if (!employee.userId || employee.loginActive !== false) {
    return { kind: 'none' }
  }
  const email = employee.userEmail ?? null
  if (!access?.canManageMembers) {
    return { kind: 'no_permission', email }
  }
  return { kind: 'allowed', email }
}
