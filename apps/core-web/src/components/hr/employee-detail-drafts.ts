import { defaultPlannable } from '@/components/hr/employee-plannable'
import { approxLeaveDays } from '@/lib/hr-leave-minutes'
import type { Employee, EmployeeRole, UpdateEmployeePayload } from '@/api/employees'

/** Sentinel for "default language" in the language picker (Radix Select forbids empty item values). */
export const DEFAULT_LANGUAGE_VALUE = '__DEFAULT__'

export type MasterDraft = {
  name: string
  role: EmployeeRole
  plannable: boolean
  hiredOn: string
  /** `''` means "default (target language)". */
  motherLanguageCode: string
  userId: string | null
  isActive: boolean
  /** Kept as typed text; validated on save. */
  sortOrder: string
}

export type EmployeeSection = 'master' | 'productivity' | 'schedule' | 'leave'

export type DirtySections = Record<EmployeeSection, boolean>

export const CLEAN_SECTIONS: DirtySections = { master: false, productivity: false, schedule: false, leave: false }

export function masterDraftFromEmployee(employee: Employee): MasterDraft {
  return {
    name: employee.name,
    role: employee.role,
    plannable: employee.plannable,
    hiredOn: employee.hiredOn ?? '',
    motherLanguageCode: employee.motherLanguageCode ?? '',
    userId: employee.userId ?? null,
    isActive: employee.isActive,
    sortOrder: String(employee.sortOrder),
  }
}

/** What the server ends up with when only the role is sent: a change of the default resets the setting. */
function serverPlannable(role: EmployeeRole, employee: Pick<Employee, 'role' | 'plannable'>): boolean {
  const next = defaultPlannable(role)
  return next === defaultPlannable(employee.role) ? employee.plannable : next
}

/** The employee after a saved patch, including what the server does to "plannable". */
export function applyMasterPatch(employee: Employee, patch: UpdateEmployeePayload): Employee {
  const plannable = patch.plannable ?? serverPlannable(patch.role ?? employee.role, employee)
  return { ...employee, ...patch, plannable } as Employee
}

/** A save that takes a plannable employee off the board: open orders need a decision (AUT-3050, AUT-3066). */
export function leavesPlanning(employee: Employee | null, patch: UpdateEmployeePayload | null): boolean {
  return !!employee?.plannable && !!patch && !applyMasterPatch(employee, patch).plannable
}

/** Only the fields that differ from the saved employee, ready for PATCH. */
export function buildMasterPatch(draft: MasterDraft, employee: Employee): UpdateEmployeePayload {
  const saved = masterDraftFromEmployee(employee)
  const patch: UpdateEmployeePayload = {}
  const name = draft.name.trim()
  if (name !== saved.name) patch.name = name
  if (draft.role !== saved.role) patch.role = draft.role
  if (draft.plannable !== serverPlannable(draft.role, employee)) patch.plannable = draft.plannable
  if (draft.hiredOn !== saved.hiredOn) patch.hiredOn = draft.hiredOn || null
  if (draft.motherLanguageCode !== saved.motherLanguageCode) {
    patch.motherLanguageCode = draft.motherLanguageCode || null
  }
  if (draft.userId !== saved.userId) patch.userId = draft.userId
  if (draft.isActive !== saved.isActive) patch.isActive = draft.isActive
  if (draft.sortOrder.trim() !== saved.sortOrder) patch.sortOrder = Number(draft.sortOrder.trim())
  return patch
}

export function isMasterDraftDirty(draft: MasterDraft, employee: Employee): boolean {
  return Object.keys(buildMasterPatch(draft, employee)).length > 0
}

/** Leave section: a typed allowance, or a carryover that differs from the saved value (blank counts as unchanged). */
export function isLeaveDraftDirty(allowanceDays: string, carryoverDays: string, employee: Employee, avgMinutes: number): boolean {
  const shown = approxLeaveDays(employee.carryoverMinutes, avgMinutes)
  return allowanceDays.trim() !== '' || (carryoverDays.trim() !== '' && carryoverDays.trim() !== String(shown ?? ''))
}

/** A patch that only links or removes the login account gets the account-specific messages. */
export function isAccountOnlyPatch(patch: UpdateEmployeePayload): boolean {
  const keys = Object.keys(patch)
  return keys.length === 1 && keys[0] === 'userId'
}

export function isSortOrderValid(sortOrder: string): boolean {
  const parsed = Number(sortOrder.trim())
  return sortOrder.trim() !== '' && Number.isInteger(parsed) && parsed >= 0
}
