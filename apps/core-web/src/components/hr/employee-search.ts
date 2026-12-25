import type { TFunction } from 'i18next'

import type { Employee } from '@/api/employees'
import { employeeAccountLabel } from '@/components/hr/employee-account'
import { formatRoleLabel } from '@/components/hr/EmployeeMasterDataSection'

/** True when every search word occurs in the text, in any order and ignoring case. */
export function matchesSearchWords(text: string, term: string): boolean {
  const haystack = text.toLowerCase()
  return term.toLowerCase().split(/\s+/).filter(Boolean).every((word) => haystack.includes(word))
}

/** Options of a person select narrowed by name; the chosen one stays listed so the select keeps showing it. */
export function filterPeople<T extends { id: string; name: string }>(people: readonly T[], term: string, selectedId: string) {
  const matches = people.filter((person) => matchesSearchWords(person.name, term))
  const options = people.filter((person) => person.id === selectedId || matches.includes(person))
  return { matches, options }
}

/** Search words are matched in any order, so "Hofer Lukas" finds "Lukas Hofer". */
export function matchesEmployeeSearch(
  employee: Employee,
  term: string,
  t: TFunction<'hr'>,
  accountLabels: Map<string, string>,
) {
  // Only visible text values: name, role and account e-mail (no numbers, flags or UUIDs).
  const text = [
    employee.name,
    formatRoleLabel(employee.role, t),
    employee.userEmail ?? '',
    employeeAccountLabel(employee, accountLabels) ?? '',
  ].join(' ')

  return matchesSearchWords(text, term)
}
