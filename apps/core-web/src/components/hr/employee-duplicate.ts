import type { Employee } from '@/api/employees'

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** Same name (trimmed, case-insensitive) in the tenant roster; an active match wins over an inactive one. */
export function findDuplicateEmployee(name: string, employees: readonly Employee[]): Employee | null {
  const wanted = normalizeName(name)
  if (!wanted) return null
  const matches = employees.filter((employee) => normalizeName(employee.name) === wanted)
  return matches.find((employee) => employee.isActive) ?? matches[0] ?? null
}
