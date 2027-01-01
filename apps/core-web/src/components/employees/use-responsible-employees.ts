import { useMemo } from 'react'

import { useAccess } from '@/access/use-access'
import { useEmployees, type Employee } from '@/api/employees'
import { canReadEmployees } from '@/features/actions/action-role-predicates'

type ResponsibleEmployee = Pick<Employee, 'id' | 'name'>

const byName = (a: ResponsibleEmployee, b: ResponsibleEmployee) => a.name.localeCompare(b.name)

/** Service advisors first, then the other active employees, each by name; `former` may still be set on old records. */
function groupResponsibleEmployees(employees: ReadonlyArray<Pick<Employee, 'id' | 'name' | 'role' | 'isActive'>>) {
  const active = employees.filter((employee) => employee.isActive)
  return {
    /** Who can be chosen. */
    offered: [
      ...active.filter((employee) => employee.role === 'SERVICE_ADVISOR').sort(byName),
      ...active.filter((employee) => employee.role !== 'SERVICE_ADVISOR').sort(byName),
    ] as ResponsibleEmployee[],
    former: employees.filter((employee) => !employee.isActive).sort(byName) as ResponsibleEmployee[],
  }
}

/** AUT-4906: the people who can be responsible for a record. Without `employee.read` nothing is requested. */
export function useResponsibleEmployees() {
  const readable = canReadEmployees(useAccess())
  const { data, isPending, isError } = useEmployees({
    fetchAll: true,
    includeInactive: true,
    limit: 100,
    enabled: readable,
  })
  const employees = data?.data
  const groups = useMemo(() => groupResponsibleEmployees(employees ?? []), [employees])
  return { ...groups, readable, isLoading: readable && isPending, isError }
}
