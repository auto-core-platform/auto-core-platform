import * as React from 'react'
import { toast } from 'sonner'

import type {
  Employee,
  EmployeeRole,
  useCreateEmployee,
  useDeleteEmployee,
  useUpdateEmployee,
} from '@/api/employees'
import type { usePatchLeaveBalance } from '@/api/hr'
import { ClientValidationError } from '@/api/api-error'
import { reportInvalidDateField } from '@/components/ui/date-field'
import { getErrorBody, getErrorCode, getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { approxLeaveDays, daysToMinutes } from '@/lib/hr-leave-minutes'
import { i18n } from '@/lib/i18n'
import { applyMasterPatch, buildMasterPatch, leavesPlanning, isAccountOnlyPatch, isSortOrderValid, type MasterDraft } from '@/components/hr/employee-detail-drafts'
import { handoverFields, restoreFields, type Handover } from '@/components/hr/employee-handover'

function hrT(key: string, options?: Record<string, unknown>): string {
  const t = i18n.getFixedT(i18n.language, 'hr') as (k: string, o?: Record<string, unknown>) => string
  return t(key, options)
}

export type EmployeeFormState = {
  name: string
  role: EmployeeRole
  /** Unset = role default. */
  plannable?: boolean
  sortOrder: string
  motherLanguageCode: string
  hiredOn: string
  annualLeaveDays: string
  /** '' until another site than the prefilled one is chosen. */
  siteId?: string
}

export const defaultFormState: EmployeeFormState = {
  name: '',
  role: 'MECHANIC',
  sortOrder: '0',
  motherLanguageCode: '',
  hiredOn: '',
  annualLeaveDays: '',
  siteId: '',
}

export function parseAnnualLeaveDaysFromForm(annualLeaveDays: string): number | undefined {
  const normalizedDays = annualLeaveDays.trim()
  if (!normalizedDays) {
    return undefined
  }
  const parsedDays = Number(normalizedDays)
  if (!Number.isFinite(parsedDays) || parsedDays < 0) {
    throw new ClientValidationError(hrT('employees.validation.leaveDaysNonNegative'))
  }
  return parsedDays
}

export function parseAllowanceDays(allowanceDays: string): number {
  const parsed = Number(allowanceDays.trim())
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new ClientValidationError(hrT('employees.validation.leaveDaysNonNegative'))
  }
  return parsed
}

export function parseCarryoverDays(carryover: string): number {
  const parsed = Number(carryover.trim())
  if (!carryover.trim() || !Number.isFinite(parsed) || parsed < 0) {
    throw new ClientValidationError(hrT('employees.validation.carryoverNonNegative'))
  }
  return parsed
}

/** Leave minutes as the text of a days input (one decimal, dot as separator); '' while the workday is unknown. */
export function leaveDaysInputValue(minutes: number, avgMinutesPerWorkday: number): string {
  const days = approxLeaveDays(minutes, avgMinutesPerWorkday)
  return days === null ? '' : String(days)
}

export function applyCarryoverBalanceUpdate(
  current: Employee,
  updatedBalance: { carryoverMinutes: number; year: number },
): Employee {
  const carryoverDelta = updatedBalance.carryoverMinutes - current.carryoverMinutes
  return {
    ...current,
    carryoverMinutes: updatedBalance.carryoverMinutes,
    leaveBalanceYear: updatedBalance.year,
    remainingLeaveMinutes: current.remainingLeaveMinutes + carryoverDelta,
  }
}

export function validateAndBuildCreatePayload(
  formState: EmployeeFormState,
  hasHrEditAccess: boolean,
) {
  const normalizedName = formState.name.trim()
  if (!normalizedName) {
    throw new ClientValidationError(hrT('employees.validation.nameRequired'), 'name')
  }

  const parsedSortOrder = Number(formState.sortOrder)
  if (!Number.isInteger(parsedSortOrder) || parsedSortOrder < 0) {
    throw new ClientValidationError(hrT('employees.validation.sortOrderNonNegative'))
  }

  const parsedAnnualLeaveDays = hasHrEditAccess ? parseAnnualLeaveDaysFromForm(formState.annualLeaveDays) : undefined

  return {
    name: normalizedName,
    role: formState.role,
    ...(formState.plannable !== undefined && { plannable: formState.plannable }),
    sortOrder: parsedSortOrder,
    isActive: true,
    motherLanguageCode: formState.motherLanguageCode || null,
    ...(formState.siteId && { siteId: formState.siteId }),
    ...(hasHrEditAccess
      ? {
          hiredOn: formState.hiredOn || null,
          ...(parsedAnnualLeaveDays !== undefined && {
            annualLeaveDays: parsedAnnualLeaveDays,
          }),
        }
      : {}),
  }
}

type MasterSavePlan =
  | { kind: 'invalid'; message: string }
  | { kind: 'unchanged' }
  | {
      kind: 'save'
      patch: ReturnType<typeof buildMasterPatch>
      accountOnly: boolean
      success: string
      failure: string
    }

/** Decides what a master data save sends and which messages it shows. A login-only change keeps its own texts. */
function prepareMasterSave(draft: MasterDraft, employee: Employee): MasterSavePlan {
  if (!draft.name.trim()) return { kind: 'invalid', message: hrT('employees.validation.nameRequired') }
  if (!isSortOrderValid(draft.sortOrder)) {
    return { kind: 'invalid', message: hrT('employees.validation.sortOrderNonNegative') }
  }
  const patch = buildMasterPatch(draft, employee)
  if (Object.keys(patch).length === 0) return { kind: 'unchanged' }
  const accountOnly = isAccountOnlyPatch(patch)
  const linkKey = patch.userId ? 'employees.toast.accountLinked' : 'employees.toast.accountUnlinked'
  return {
    kind: 'save',
    patch,
    accountOnly,
    success: hrT(accountOnly ? linkKey : 'employees.toast.updated'),
    failure: hrT(accountOnly ? 'employees.toast.accountUpdateFailed' : 'employees.toast.updateFailed'),
  }
}

/** A domain code (EMPLOYEE_HAS_*) carries name and count; a bare 409 keeps the generic blocked text. */
function getBlockedDeleteMessage(error: unknown): string {
  const code = getErrorCode(error)
  return code?.startsWith('EMPLOYEE_')
    ? getErrorMessage(error, hrT('employees.toast.deleteBlocked'))
    : hrT('employees.toast.deleteBlocked')
}

function undoSuccessMessage(handedOver: number, restored: number, newMechanicName?: string): string {
  const kept = handedOver - restored
  if (handedOver === 0) return hrT('employees.toast.activated')
  if (kept <= 0) return hrT('employees.toast.activatedRestored', { count: restored })
  return newMechanicName
    ? hrT('employees.toast.activatedKept', { count: kept, name: newMechanicName })
    : hrT('employees.toast.activatedKeptOther', { count: kept })
}

export type UseEmployeeTableActionsOptions = {
  createMutation: ReturnType<typeof useCreateEmployee>
  updateMutation: ReturnType<typeof useUpdateEmployee>
  deleteMutation: ReturnType<typeof useDeleteEmployee>
  patchLeaveBalanceMutation: ReturnType<typeof usePatchLeaveBalance>
  hasHrEditAccess: boolean
  selectedEmployee: Employee | null
  setSelectedEmployee: React.Dispatch<React.SetStateAction<Employee | null>>
  formState: EmployeeFormState
  /** Home site sent with a create: the one the dialog shows; '' for single-site companies. */
  createSiteId?: string
  setFormState: React.Dispatch<React.SetStateAction<EmployeeFormState>>
  onCreateOpenChange: (open: boolean) => void
  /** Called with the new employee after a successful create. */
  onCreated?: (employee: Employee) => void
  sheetAllowanceDays: string
  sheetAvgMinutes: number
  carryoverDays: string
  setCarryoverDays: React.Dispatch<React.SetStateAction<string>>
}

export function useEmployeeTableActions({
  createMutation,
  updateMutation,
  deleteMutation,
  patchLeaveBalanceMutation,
  hasHrEditAccess,
  selectedEmployee,
  setSelectedEmployee,
  formState,
  createSiteId,
  setFormState,
  onCreateOpenChange,
  onCreated,
  sheetAllowanceDays,
  sheetAvgMinutes,
  carryoverDays,
  setCarryoverDays,
}: UseEmployeeTableActionsOptions) {
  const runUpdate = React.useCallback(
    async (
      id: string,
      data: {
        name?: string
        role?: EmployeeRole
        isActive?: boolean
        sortOrder?: number
        motherLanguageCode?: string | null
        hiredOn?: string | null
        annualLeaveMinutes?: number
        userId?: string | null
        lockLogin?: boolean
        unlockLogin?: boolean
      },
      successMessage: string,
      fallbackMessage: string,
    ) => {
      try {
        await updateMutation.mutateAsync({ id, data })
        toast.success(successMessage)
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, fallbackMessage))
        throw error
      }
    },
    [updateMutation],
  )

  const [nameError, setNameError] = React.useState<string | null>(null)

  const handleCreate = React.useCallback(
    async (event?: React.SyntheticEvent) => {
      event?.preventDefault()
      if (event?.currentTarget instanceof HTMLFormElement && reportInvalidDateField(event.currentTarget)) return

      setNameError(null)
      let payload: ReturnType<typeof validateAndBuildCreatePayload>
      try {
        payload = validateAndBuildCreatePayload({ ...formState, siteId: createSiteId }, hasHrEditAccess)
      } catch (error: unknown) {
        if (error instanceof ClientValidationError && error.field === 'name') {
          setNameError(getErrorMessage(error))
        } else {
          toast.error(getErrorMessage(error, hrT('employees.toast.createFailed')))
        }
        return
      }

      try {
        const createdEmployee = await createMutation.mutateAsync(payload)
        toast.success(hrT('employees.toast.created'))
        setFormState(defaultFormState)
        onCreateOpenChange(false)
        onCreated?.(createdEmployee)
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, hrT('employees.toast.createFailed')))
      }
    },
    [createMutation, createSiteId, formState, hasHrEditAccess, onCreateOpenChange, onCreated, setFormState],
  )

  /** Reactivates and gives the handed-over orders back; the toast names what stayed with the new mechanic. */
  const undoDeactivation = React.useCallback(
    async (id: string, handedOver: string[], from?: Handover, fromName?: string, unlockLogin?: boolean) => {
      try {
        const updated = await updateMutation.mutateAsync({
          id,
          data: {
            isActive: true,
            ...restoreFields(handedOver, from),
            ...(unlockLogin && { unlockLogin: true }),
          },
        })
        toast.success(undoSuccessMessage(handedOver.length, updated.restoredOrderCount ?? 0, fromName))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, hrT('employees.toast.updateStatusFailed')))
      }
    },
    [updateMutation],
  )

  const handleDeactivate = React.useCallback(
    async (
      id: string,
      handover?: Handover,
      reassignToName?: string,
      lockLogin?: boolean,
      /** Other master data that must be saved in the same request (role change away from mechanic). */
      withPatch?: ReturnType<typeof buildMasterPatch>,
    ) => {
      let handedOver: string[] = []
      try {
        const updated = await updateMutation.mutateAsync({
          id,
          data: {
            ...withPatch,
            isActive: false,
            ...handoverFields(handover),
            ...(lockLogin !== undefined && { lockLogin }),
          },
        })
        handedOver = updated.reassignedOrderIds ?? []
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, hrT('employees.toast.updateStatusFailed')))
        return false
      }
      // No undo after a combined role change: the orders cannot go back to a non-mechanic.
      const undo = {
        label: hrT('employees.toast.undo'),
        onClick: () => {
          void undoDeactivation(id, handedOver, handover, reassignToName, lockLogin)
        },
      }
      toast.success(hrT('employees.toast.deactivated'), withPatch ? undefined : { action: undo })
      return true
    },
    [undoDeactivation, updateMutation],
  )

  const handleDelete = React.useCallback(
    async (id: string) => {
      try {
        const result = await deleteMutation.mutateAsync(id)
        if (result.deleted) {
          toast.success(hrT('employees.toast.deleted'))
          return
        }

        toast.success(hrT('employees.toast.deactivated'))
      } catch (error: unknown) {
        // 409 (AUT-1399): the domain code names the blocking records; an active employee can be deactivated instead.
        const blocked = getErrorStatus(error) === 409
        // The server reports the current state, so a reactivated (stale-row) employee still gets the action.
        const isActive = getErrorBody(error)?.isActive === 'true'
        const message = blocked
          ? getBlockedDeleteMessage(error)
          : getErrorMessage(error, hrT('employees.toast.deleteFailed'))
        toast.error(
          message,
          blocked && isActive
            ? {
                action: {
                  label: hrT('employees.deactivate'),
                  onClick: () => void handleDeactivate(id),
                },
              }
            : undefined,
        )
      }
    },
    [deleteMutation, handleDeactivate],
  )

  const handleSaveAllowanceDays = React.useCallback(async (): Promise<boolean> => {
    if (!selectedEmployee || !hasHrEditAccess || !sheetAllowanceDays.trim()) return true

    let parsedDays: number
    try {
      parsedDays = parseAllowanceDays(sheetAllowanceDays)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, hrT('employees.validation.leaveDaysNonNegative')))
      return false
    }

    const annualLeaveMinutes = daysToMinutes(parsedDays, sheetAvgMinutes)
    if (annualLeaveMinutes === selectedEmployee.annualLeaveMinutes) return true

    try {
      await runUpdate(
        selectedEmployee.id,
        { annualLeaveMinutes },
        hrT('employees.toast.leaveAllowanceUpdated'),
        hrT('employees.toast.updateLeaveAllowanceFailed'),
      )
      setSelectedEmployee((current) =>
        current?.id === selectedEmployee.id ? { ...current, annualLeaveMinutes } : current,
      )
      return true
    } catch {
      // runUpdate already toasted
      return false
    }
  }, [
    hasHrEditAccess,
    runUpdate,
    selectedEmployee,
    setSelectedEmployee,
    sheetAllowanceDays,
    sheetAvgMinutes,
  ])

  const handleSaveCarryover = React.useCallback(async (): Promise<boolean> => {
    if (!selectedEmployee || !hasHrEditAccess || !carryoverDays.trim()) return true

    let parsedCarryoverDays: number
    try {
      parsedCarryoverDays = parseCarryoverDays(carryoverDays)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, hrT('employees.validation.carryoverNonNegative')))
      return false
    }

    // The input shows rounded days: an untouched value must not rewrite the exact minutes.
    const avgMinutes = selectedEmployee.averageWorkdayMinutes
    const shownDays = leaveDaysInputValue(selectedEmployee.carryoverMinutes, avgMinutes)
    if (carryoverDays.trim() === shownDays) return true
    const parsedCarryoverMinutes = daysToMinutes(parsedCarryoverDays, avgMinutes)
    if (parsedCarryoverMinutes === selectedEmployee.carryoverMinutes) return true

    try {
      const updatedBalance = await patchLeaveBalanceMutation.mutateAsync({
        employeeId: selectedEmployee.id,
        data: {
          year: selectedEmployee.leaveBalanceYear,
          carryoverMinutes: parsedCarryoverMinutes,
        },
      })

      setSelectedEmployee((current) =>
        current?.id === selectedEmployee.id
          ? applyCarryoverBalanceUpdate(current, updatedBalance)
          : current,
      )
      setCarryoverDays(leaveDaysInputValue(updatedBalance.carryoverMinutes, avgMinutes))
      toast.success(hrT('employees.toast.carryoverUpdated'))
      return true
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, hrT('employees.toast.updateCarryoverFailed')))
      return false
    }
  }, [
    carryoverDays,
    hasHrEditAccess,
    patchLeaveBalanceMutation,
    selectedEmployee,
    setCarryoverDays,
    setSelectedEmployee,
  ])

  const [pendingMasterPatch, setPendingMasterPatch] = React.useState<ReturnType<typeof buildMasterPatch> | null>(null)

  /** Saves the other master data before a (de)activation; false after a failed save (already toasted). */
  const saveRest = React.useCallback(
    async (id: string, rest: ReturnType<typeof buildMasterPatch>) => {
      try {
        await runUpdate(id, rest, hrT('employees.toast.updated'), hrT('employees.toast.updateFailed'))
      } catch {
        return false
      }
      setSelectedEmployee((current) => (current?.id === id ? applyMasterPatch(current, rest) : current))
      return true
    },
    [runUpdate, setSelectedEmployee],
  )

  const confirmDeactivate = React.useCallback(
    async (id: string, handover?: Handover, reassignToName?: string, lockLogin?: boolean) => {
      const rest = pendingMasterPatch
      setPendingMasterPatch(null)
      const combined = leavesPlanning(selectedEmployee, rest) ? rest : null
      if (!combined && rest && Object.keys(rest).length > 0) {
        if (!(await saveRest(id, rest))) return
      }
      const done = await handleDeactivate(id, handover, reassignToName, lockLogin, combined ?? undefined)
      if (done) {
        setSelectedEmployee((current) =>
          current?.id === id
            ? { ...applyMasterPatch(current, combined ?? {}), isActive: false, ...(lockLogin && { loginActive: false }) }
            : current,
        )
      }
    },
    [handleDeactivate, pendingMasterPatch, saveRest, selectedEmployee, setSelectedEmployee],
  )

  const confirmRoleChange = React.useCallback(
    async (id: string, handover?: Handover) => {
      const patch = pendingMasterPatch
      setPendingMasterPatch(null)
      if (!patch) return
      try {
        await runUpdate(
          id,
          { ...patch, ...handoverFields(handover) },
          hrT('employees.toast.updated'),
          hrT('employees.toast.updateFailed'),
        )
      } catch {
        return // runUpdate already toasted
      }
      setSelectedEmployee((current) => (current?.id === id ? applyMasterPatch(current, patch) : current))
    },
    [pendingMasterPatch, runUpdate, setSelectedEmployee],
  )

  const confirmActivate = React.useCallback(
    async (id: string, unlockLogin?: boolean) => {
      const rest = pendingMasterPatch
      setPendingMasterPatch(null)
      if (rest && Object.keys(rest).length > 0) {
        if (!(await saveRest(id, rest))) return
      }
      try {
        await runUpdate(
          id,
          { isActive: true, ...(unlockLogin !== undefined && { unlockLogin }) },
          hrT('employees.toast.activated'),
          hrT('employees.toast.updateStatusFailed'),
        )
        setSelectedEmployee((current) =>
          current?.id === id
            ? { ...current, isActive: true, ...(unlockLogin && { loginActive: true }) }
            : current,
        )
      } catch {
        // runUpdate already toasted
      }
    },
    [pendingMasterPatch, runUpdate, saveRest, setSelectedEmployee],
  )

  const cancelDeactivate = React.useCallback(() => setPendingMasterPatch(null), [])

  const [accountError, setAccountError] = React.useState<string | null>(null)
  const selectedId = selectedEmployee?.id
  React.useEffect(() => {
    setAccountError(null)
  }, [selectedId])

  /** Saves all changed master data fields (name, role, hire date, language, account) in one PATCH. */
  const handleSaveMaster = React.useCallback(
    async (
      draft: MasterDraft,
      requestDeactivate?: (employee: Employee) => void,
      requestActivate?: (employee: Employee) => void,
      requestRoleChange?: (employee: Employee) => void,
    ): Promise<boolean> => {
      if (!selectedEmployee) return false
      setAccountError(null)
      const plan = prepareMasterSave(draft, selectedEmployee)
      if (plan.kind === 'invalid') {
        toast.error(plan.message)
        return false
      }
      if (plan.kind === 'unchanged') return true
      if (plan.patch.isActive === false && requestDeactivate) {
        // Deactivating must go through the open-orders dialog; the other fields are saved on confirm.
        const rest = { ...plan.patch }
        delete rest.isActive
        setPendingMasterPatch(rest)
        requestDeactivate(selectedEmployee)
        return false
      }
      if (plan.patch.isActive === true && selectedEmployee.loginActive === false && requestActivate) {
        const rest = { ...plan.patch }
        delete rest.isActive
        setPendingMasterPatch(rest)
        requestActivate(selectedEmployee)
        return false
      }
      if (requestRoleChange && leavesPlanning(selectedEmployee, plan.patch)) {
        setPendingMasterPatch(plan.patch)
        requestRoleChange(selectedEmployee)
        return false
      }
      try {
        await runUpdate(selectedEmployee.id, plan.patch, plan.success, plan.failure)
        setSelectedEmployee((current) =>
          current?.id === selectedEmployee.id
            ? {
                ...applyMasterPatch(current, plan.patch),
                ...('userId' in plan.patch && { userEmail: null, userDisplayName: null }),
              }
            : current,
        )
        return true
      } catch (error: unknown) {
        // runUpdate already toasted; the message also stays inline, a toast is easy to miss in a side sheet.
        if (plan.accountOnly) setAccountError(getErrorMessage(error, plan.failure))
        return false
      }
    },
    [runUpdate, selectedEmployee, setSelectedEmployee],
  )

  return {
    runUpdate,
    accountError,
    handleSaveMaster,
    handleCreate,
    nameError,
    clearNameError: () => setNameError(null),
    handleDelete,
    handleDeactivate,
    handleSaveAllowanceDays,
    handleSaveCarryover,
    confirmDeactivate,
    confirmActivate,
    confirmRoleChange,
    /** The pending dialog only ends plannability, the role stays. */
    pendingUnplanOnly: pendingMasterPatch !== null && pendingMasterPatch.role === undefined,
    cancelDeactivate,
  }
}
