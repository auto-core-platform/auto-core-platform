import type { Employee, EmployeeRole } from '@/api/employees'

export const DEFAULT_LANGUAGE_VALUE = '__DEFAULT__'

export type EmployeeMasterFormState = {
  role: EmployeeRole
  motherLanguageCode: string
  isActive: boolean
  sortOrder: string
  hiredOn: string
}

export type EmployeeMasterPatch = {
  role?: EmployeeRole
  motherLanguageCode?: string | null
  isActive?: boolean
  sortOrder?: number
  hiredOn?: string | null
}

export function toMasterFormState(employee: Employee): EmployeeMasterFormState {
  return {
    role: employee.role,
    motherLanguageCode: employee.motherLanguageCode ?? DEFAULT_LANGUAGE_VALUE,
    isActive: employee.isActive,
    sortOrder: String(employee.sortOrder),
    hiredOn: employee.hiredOn ?? '',
  }
}

export function isSortOrderValid(sortOrder: string): boolean {
  const parsed = Number(sortOrder.trim())
  return sortOrder.trim() !== '' && Number.isInteger(parsed) && parsed >= 0
}

/** Only the fields that differ from the stored employee; an empty patch means nothing to save. */
export function buildMasterPatch(employee: Employee, form: EmployeeMasterFormState): EmployeeMasterPatch {
  const initial = toMasterFormState(employee)
  const patch: EmployeeMasterPatch = {}
  if (form.role !== initial.role) patch.role = form.role
  if (form.motherLanguageCode !== initial.motherLanguageCode) {
    patch.motherLanguageCode = form.motherLanguageCode === DEFAULT_LANGUAGE_VALUE ? null : form.motherLanguageCode
  }
  if (form.isActive !== initial.isActive) patch.isActive = form.isActive
  if (form.sortOrder.trim() !== initial.sortOrder) patch.sortOrder = Number(form.sortOrder.trim())
  if (form.hiredOn !== initial.hiredOn) patch.hiredOn = form.hiredOn || null
  return patch
}
