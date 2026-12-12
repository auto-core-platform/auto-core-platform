import type { TFunction } from 'i18next'

import type { Employee } from '@/api/employees'
import { employeeAccountLabel } from '@/components/hr/employee-account'
import { formatRoleLabel } from '@/components/hr/EmployeeMasterDataSection'

/** Search words are matched in any order, so "Hofer Lukas" finds "Lukas Hofer". */
export function matchesEmployeeSearch(
  employee: Employee,
  term: string,
  t: TFunction<'hr'>,
  accountLabels: Map<string, string>,
) {
  const words = term.split(/\s+/).filter(Boolean)
  if (words.length === 0) return true

  // Only visible text values: name, role and account e-mail (no numbers, flags or UUIDs).
  const haystack = [
    employee.name,
    formatRoleLabel(employee.role, t),
    employee.userEmail ?? '',
    employeeAccountLabel(employee, accountLabels) ?? '',
  ]
    .join(' ')
    .toLowerCase()

  return words.every((word) => haystack.includes(word))
}
