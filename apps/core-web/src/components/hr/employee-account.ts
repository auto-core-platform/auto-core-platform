import * as React from 'react'

import type { Employee } from '@/api/employees'
import { isMechanicAccountRole } from '@/access/team-member-access'
import { useEmployees } from '@/api/employees'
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

/** userId -> name of the employee that already holds the account. */
export function buildLinkedAccountMap(employees: Pick<Employee, 'id' | 'name' | 'userId'>[] | undefined): Map<string, { employeeId: string; name: string }> {
  const linked = new Map<string, { employeeId: string; name: string }>()
  for (const employee of employees ?? []) {
    if (employee.userId) linked.set(employee.userId, { employeeId: employee.id, name: employee.name })
  }
  return linked
}

/** Members taken by another employee are not selectable. */
export function isLinkedElsewhere(
  linked: Map<string, { employeeId: string; name: string }>,
  userId: string,
  employeeId: string,
): boolean {
  const holder = linked.get(userId)
  return Boolean(holder && holder.employeeId !== employeeId)
}

/** Free accounts first (TECH first for mechanics), accounts linked to someone else last. */
export function sortAccountOptions(
  options: TenantMember[],
  linked: Map<string, { employeeId: string; name: string }>,
  employee: Pick<Employee, 'id' | 'role'>,
): TenantMember[] {
  const rank = (member: TenantMember) => {
    if (isLinkedElsewhere(linked, member.userId, employee.id)) return 2
    return employee.role === 'MECHANIC' && !isMechanicAccountRole(member.role) ? 1 : 0
  }
  return [...options].sort((a, b) => rank(a) - rank(b))
}

/** Team members for the account picker and labels; only loaded for roles that may edit HR data. */
export function useEmployeeAccounts(enabled: boolean) {
  const query = useTenantMembers({ limit: 100, includeInactive: true }, { enabled })
  const members = query.data?.data
  const labels = React.useMemo(() => buildMemberLabelMap(members), [members])
  const employeesQuery = useEmployees({ includeInactive: true, fetchAll: true, limit: 100, enabled })
  const employeeRows = employeesQuery.data?.data
  const linked = React.useMemo(() => buildLinkedAccountMap(employeeRows), [employeeRows])
  return { members, labels, linked, isLoading: query.isLoading || employeesQuery.isLoading, isError: query.isError || employeesQuery.isError, canRead: enabled }
}
