import * as React from 'react'

import type { Employee } from '@/api/employees'
import { useTenantMembers, type TenantMember } from '@/api/tenant-members'

/** Sentinel for "no account" in the picker (Radix Select forbids empty item values). */
export const NO_ACCOUNT_VALUE = '__none__'

export function memberDisplayName(member: Pick<TenantMember, 'firstName' | 'lastName'>): string {
  return [member.firstName, member.lastName]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(' ')
}

/** "Name (email)" or only the email when the account has no name. Never a UUID. */
export function memberLabel(member: Pick<TenantMember, 'firstName' | 'lastName' | 'email'>): string {
  const name = memberDisplayName(member)
  return name ? `${name} (${member.email})` : member.email
}

/** Label of the login linked to an employee: API e-mail/name first, member list as fallback. Never a UUID. */
export function employeeAccountLabel(
  employee: Pick<Employee, 'userId' | 'userEmail' | 'userDisplayName'>,
  accountLabels: Map<string, string>,
): string | null {
  if (employee.userEmail) {
    return employee.userDisplayName ? `${employee.userDisplayName} (${employee.userEmail})` : employee.userEmail
  }
  return employee.userId ? (accountLabels.get(employee.userId) ?? null) : null
}

export function buildMemberLabelMap(members: TenantMember[] | undefined): Map<string, string> {
  return new Map((members ?? []).map((member) => [member.userId, memberLabel(member)]))
}

/** Accounts that can still be linked: active members, plus the account this employee already holds. */
export function selectableMembers(
  members: TenantMember[] | undefined,
  currentUserId: string | null | undefined,
): TenantMember[] {
  return (members ?? []).filter((member) => member.isActive || member.userId === currentUserId)
}

/** Team members for the account picker and labels; only loaded for roles that may edit HR data. */
export function useEmployeeAccounts(enabled: boolean) {
  const query = useTenantMembers({ limit: 100, includeInactive: true }, { enabled })
  const members = query.data?.data
  const labels = React.useMemo(() => buildMemberLabelMap(members), [members])
  return { members, labels, isLoading: query.isLoading, isError: query.isError, canRead: enabled }
}
