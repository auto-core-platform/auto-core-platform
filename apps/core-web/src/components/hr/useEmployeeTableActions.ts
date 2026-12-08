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
import { getErrorBody, getErrorCode, getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { daysToMinutes } from '@/lib/hr-leave-minutes'
import { i18n } from '@/lib/i18n'
import type { EmployeeMasterPatch } from '@/components/hr/employee-master-form'

export const MIN_LEAVE_MINUTES = 0

function hrT(key: string, options?: Record<string, unknown>): string {
  const t = i18n.getFixedT(i18n.language, 'hr') as (k: string, o?: Record<string, unknown>) => string
  return t(key, options)
}

export type EmployeeFormState = {
  name: string
  role: EmployeeRole
  sortOrder: string
  motherLanguageCode: string
  hiredOn: string
  annualLeaveDays: string
}

export const defaultFormState: EmployeeFormState = {
  name: '',
  role: 'MECHANIC',
  sortOrder: '0',
  motherLanguageCode: '',
  hiredOn: '',
  annualLeaveDays: '',
}

export function parseAnnualLeaveDaysFromForm(annualLeaveDays: string): number | undefined {
  const normalizedDays = annualLeaveDays.trim()
  if (!normalizedDays) {
    return undefined
  }
  const parsedDays = Number(normalizedDays)
  if (!Number.isFinite(parsedDays) || parsedDays < 0) {
    throw new Error(hrT('employees.validation.leaveDaysNonNegative'))
  }
  return parsedDays
}

export function parseAllowanceDays(allowanceDays: string): number {
  const parsed = Number(allowanceDays.trim())
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(hrT('employees.validation.leaveDaysNonNegative'))
  }
  return parsed
}

export function parseCarryoverMinutes(carryover: string): number {
  const parsed = Number(carryover.trim())
  if (!Number.isInteger(parsed) || parsed < MIN_LEAVE_MINUTES) {
    throw new Error(hrT('employees.validation.carryoverNonNegative'))
  }
  return parsed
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
    throw new Error(hrT('employees.validation.nameRequired'))
  }

  const parsedSortOrder = Number(formState.sortOrder)
  if (!Number.isInteger(parsedSortOrder) || parsedSortOrder < 0) {
    throw new Error(hrT('employees.validation.sortOrderNonNegative'))
  }

  const parsedAnnualLeaveDays = hasHrEditAccess ? parseAnnualLeaveDaysFromForm(formState.annualLeaveDays) : undefined

  return {
    name: normalizedName,
    role: formState.role,
    sortOrder: parsedSortOrder,
    isActive: true,
    motherLanguageCode: formState.motherLanguageCode || null,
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

/** A domain code (EMPLOYEE_HAS_*) carries name and count; a bare 409 keeps the generic blocked text. */
function getBlockedDeleteMessage(error: unknown): string {
  const code = getErrorCode(error)
  return code?.startsWith('EMPLOYEE_')
    ? getErrorMessage(error, hrT('employees.toast.deleteBlocked'))
    : hrT('employees.toast.deleteBlocked')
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
  setFormState: React.Dispatch<React.SetStateAction<EmployeeFormState>>
  onCreateOpenChange: (open: boolean) => void
  sheetAllowanceDays: string
  sheetAvgMinutes: number
  carryoverMinutes: string
  setCarryoverMinutes: React.Dispatch<React.SetStateAction<string>>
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
  setFormState,
  onCreateOpenChange,
  sheetAllowanceDays,
  sheetAvgMinutes,
  carryoverMinutes,
  setCarryoverMinutes,
}: UseEmployeeTableActionsOptions) {
  const runUpdate = React.useCallback(
    async (
      id: string,
      data: {
        name?: string
        role?: EmployeeRole
        isActive?: boolean
        reassignOpenOrdersTo?: string | null
        sortOrder?: number
        motherLanguageCode?: string | null
        hiredOn?: string | null
        annualLeaveMinutes?: number
        userId?: string | null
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

  const handleCreate = React.useCallback(
    async (event?: React.SyntheticEvent) => {
      event?.preventDefault()

      let payload: ReturnType<typeof validateAndBuildCreatePayload>
      try {
        payload = validateAndBuildCreatePayload(formState, hasHrEditAccess)
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, hrT('employees.toast.createFailed')))
        return
      }

      try {
        await createMutation.mutateAsync(payload)
        toast.success(hrT('employees.toast.created'))
        setFormState(defaultFormState)
        onCreateOpenChange(false)
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, hrT('employees.toast.createFailed')))
      }
    },
    [createMutation, formState, hasHrEditAccess, onCreateOpenChange, setFormState],
  )

  const handleDeactivate = React.useCallback(
    async (id: string, reassignOpenOrdersTo?: string | null) => {
      try {
        await updateMutation.mutateAsync({
          id,
          data: { isActive: false, ...(reassignOpenOrdersTo !== undefined && { reassignOpenOrdersTo }) },
        })
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, hrT('employees.toast.updateStatusFailed')))
        return false
      }
      toast.success(hrT('employees.toast.deactivated'), {
        action: {
          label: hrT('employees.toast.undo'),
          onClick: () => {
            void runUpdate(
              id,
              { isActive: true },
              hrT('employees.toast.activated'),
              hrT('employees.toast.updateStatusFailed'),
            ).catch(() => undefined)
          },
        },
      })
      return true
    },
    [runUpdate, updateMutation],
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

  const handleSaveAllowanceDays = React.useCallback(async () => {
    if (!selectedEmployee || !hasHrEditAccess || !sheetAllowanceDays.trim()) return

    let parsedDays: number
    try {
      parsedDays = parseAllowanceDays(sheetAllowanceDays)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, hrT('employees.validation.leaveDaysNonNegative')))
      return
    }

    const annualLeaveMinutes = daysToMinutes(parsedDays, sheetAvgMinutes)
    if (annualLeaveMinutes === selectedEmployee.annualLeaveMinutes) return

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
    } catch {
      // runUpdate already toasted
    }
  }, [
    hasHrEditAccess,
    runUpdate,
    selectedEmployee,
    setSelectedEmployee,
    sheetAllowanceDays,
    sheetAvgMinutes,
  ])

  const handleSaveCarryover = React.useCallback(async () => {
    if (!selectedEmployee || !hasHrEditAccess || !carryoverMinutes.trim()) return

    let parsedCarryoverMinutes: number
    try {
      parsedCarryoverMinutes = parseCarryoverMinutes(carryoverMinutes)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, hrT('employees.validation.carryoverNonNegative')))
      return
    }

    if (parsedCarryoverMinutes === selectedEmployee.carryoverMinutes) return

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
      setCarryoverMinutes(String(updatedBalance.carryoverMinutes))
      toast.success(hrT('employees.toast.carryoverUpdated'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, hrT('employees.toast.updateCarryoverFailed')))
    }
  }, [
    carryoverMinutes,
    hasHrEditAccess,
    patchLeaveBalanceMutation,
    selectedEmployee,
    setCarryoverMinutes,
    setSelectedEmployee,
  ])

  const handleSaveMaster = React.useCallback(
    async (patch: EmployeeMasterPatch) => {
      if (!selectedEmployee || !hasHrEditAccess) return
      const id = selectedEmployee.id
      await runUpdate(id, patch, hrT('employees.toast.updated'), hrT('employees.toast.updateFailed'))
      setSelectedEmployee((current) => (current?.id === id ? { ...current, ...patch } : current))
    },
    [hasHrEditAccess, runUpdate, selectedEmployee, setSelectedEmployee],
  )

  // Deactivating from the form must go through the open-orders dialog; the other fields are saved on confirm.
  const [pendingMasterPatch, setPendingMasterPatch] = React.useState<EmployeeMasterPatch | null>(null)

  const handleSaveMasterOrDeactivate = React.useCallback(
    async (patch: EmployeeMasterPatch, requestDeactivate: (employee: Employee) => void) => {
      if (patch.isActive !== false || !selectedEmployee) return handleSaveMaster(patch)
      const rest = { ...patch }
      delete rest.isActive
      setPendingMasterPatch(rest)
      requestDeactivate(selectedEmployee)
    },
    [handleSaveMaster, selectedEmployee],
  )

  const confirmDeactivate = React.useCallback(
    async (id: string, reassignOpenOrdersTo?: string | null) => {
      const rest = pendingMasterPatch
      setPendingMasterPatch(null)
      if (rest && Object.keys(rest).length > 0) {
        try {
          await runUpdate(id, rest, hrT('employees.toast.updated'), hrT('employees.toast.updateFailed'))
        } catch {
          return
        }
        setSelectedEmployee((current) => (current?.id === id ? { ...current, ...rest } : current))
      }
      const done = await handleDeactivate(id, reassignOpenOrdersTo)
      if (done) setSelectedEmployee((current) => (current?.id === id ? { ...current, isActive: false } : current))
    },
    [handleDeactivate, pendingMasterPatch, runUpdate, setSelectedEmployee],
  )

  const cancelDeactivate = React.useCallback(() => setPendingMasterPatch(null), [])

  const [accountError, setAccountError] = React.useState<string | null>(null)
  const selectedId = selectedEmployee?.id
  React.useEffect(() => {
    setAccountError(null)
  }, [selectedId])

  const handleAccountChange = React.useCallback(
    async (userId: string | null) => {
      if (!selectedEmployee || !hasHrEditAccess || (selectedEmployee.userId ?? null) === userId) return
      setAccountError(null)
      try {
        await runUpdate(
          selectedEmployee.id,
          { userId },
          hrT(userId ? 'employees.toast.accountLinked' : 'employees.toast.accountUnlinked'),
          hrT('employees.toast.accountUpdateFailed'),
        )
        setSelectedEmployee((current) =>
          current?.id === selectedEmployee.id
            ? { ...current, userId, userEmail: null, userDisplayName: null }
              : current,
        )
      } catch (error: unknown) {
        // runUpdate already toasted; the message also stays inline, a toast is easy to miss in a side sheet.
        setAccountError(getErrorMessage(error, hrT('employees.toast.accountUpdateFailed')))
      }
    },
    [hasHrEditAccess, runUpdate, selectedEmployee, setSelectedEmployee],
  )

  return {
    runUpdate,
    accountError,
    handleAccountChange,
    handleCreate,
    handleDelete,
    handleDeactivate,
    handleSaveAllowanceDays,
    handleSaveCarryover,
    handleSaveMasterOrDeactivate,
    confirmDeactivate,
    cancelDeactivate,
  }
}
