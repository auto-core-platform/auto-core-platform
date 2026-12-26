import type { Employee, EmployeeRole } from '@/api/employees'

export type EmployeeStatusFilter = 'active' | 'inactive' | 'all'

export const EMPLOYEE_STATUS_FILTERS: EmployeeStatusFilter[] = ['active', 'inactive', 'all']
export const EMPLOYEE_ROLE_FILTERS: EmployeeRole[] = ['MECHANIC', 'SERVICE_ADVISOR', 'PARTS_CLERK']

type UrlFilter = { field: string; value: string }

export function readEmployeeFilters(filters: UrlFilter[]): {
  status: EmployeeStatusFilter
  role: EmployeeRole | undefined
  site: string | undefined
} {
  const status = filters.find((filter) => filter.field === 'status')?.value
  const role = filters.find((filter) => filter.field === 'role')?.value
  return {
    status: EMPLOYEE_STATUS_FILTERS.find((candidate) => candidate === status) ?? 'active',
    role: EMPLOYEE_ROLE_FILTERS.find((candidate) => candidate === role),
    site: filters.find((filter) => filter.field === 'site')?.value,
  }
}

/** The default (Aktiv) is not written to the URL; any other choice is. */
export function withEmployeeFilter<T extends { id: string; value: unknown }>(
  current: T[],
  id: 'status' | 'role' | 'site',
  value: string | undefined,
): T[] {
  const rest = current.filter((filter) => filter.id !== id)
  if (value === undefined || (id === 'status' && value === 'active')) return rest
  return [...rest, { id, value } as T]
}

export function matchesStatusFilter(employee: Pick<Employee, 'isActive'>, status: EmployeeStatusFilter): boolean {
  if (status === 'all') return true
  return status === 'active' ? employee.isActive : !employee.isActive
}
