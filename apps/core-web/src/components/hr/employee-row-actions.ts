import type { TFunction } from 'i18next'

import type { Employee } from '@/api/employees'

type EmployeeRowHandlers = {
  /** Opening the detail needs `employee.details.read`. */
  canOpen: boolean
  canUpdate: boolean
  canDelete: boolean
  openDetails: (employee: Employee) => void
  deactivate: (employee: Employee) => void
  activate: (employee: Employee) => void
  remove: (employee: Employee) => void
}

/** Row context menu: active rows can be deactivated (via dialog), inactive ones activated or deleted. */
export function getEmployeeRowActions(employee: Employee, t: TFunction<'hr'>, handlers: EmployeeRowHandlers) {
  const details = handlers.canOpen
    ? [{ label: t('employees.details'), onClick: () => handlers.openDetails(employee) }]
    : []
  if (employee.isActive) {
    return handlers.canUpdate
      ? [...details, { label: t('employees.deactivate'), onClick: () => handlers.deactivate(employee) }]
      : details
  }
  return [
    ...details,
    ...(handlers.canUpdate ? [{ label: t('employees.activate'), onClick: () => handlers.activate(employee) }] : []),
    ...(handlers.canDelete
      ? [{ label: t('employees.deletePermanently'), destructive: true, onClick: () => handlers.remove(employee) }]
      : []),
  ]
}
