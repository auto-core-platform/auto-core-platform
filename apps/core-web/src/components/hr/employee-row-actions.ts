import type { TFunction } from 'i18next'

import type { Employee } from '@/api/employees'

type EmployeeRowHandlers = {
  openDetails: (employee: Employee) => void
  deactivate: (employee: Employee) => void
  activate: (employee: Employee) => void
  remove: (employee: Employee) => void
}

/** Row context menu: active rows can be deactivated (via dialog), inactive ones activated or deleted. */
export function getEmployeeRowActions(employee: Employee, t: TFunction<'hr'>, handlers: EmployeeRowHandlers) {
  const details = { label: t('employees.details'), onClick: () => handlers.openDetails(employee) }
  if (employee.isActive) {
    return [details, { label: t('employees.deactivate'), onClick: () => handlers.deactivate(employee) }]
  }
  return [
    details,
    { label: t('employees.activate'), onClick: () => handlers.activate(employee) },
    { label: t('employees.deletePermanently'), destructive: true, onClick: () => handlers.remove(employee) },
  ]
}
