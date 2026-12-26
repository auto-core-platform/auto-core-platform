import type { EmployeeRole } from '@/api/employees'

/** Without an explicit setting only mechanics are plannable (AUT-3066, mirrors the API). */
export function defaultPlannable(role: EmployeeRole): boolean {
  return role === 'MECHANIC'
}
