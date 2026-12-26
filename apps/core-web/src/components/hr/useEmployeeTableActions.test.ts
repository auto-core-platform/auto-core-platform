import { renderHook, act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import type { Employee, useCreateEmployee, useDeleteEmployee, useUpdateEmployee } from '@/api/employees'
import type { usePatchLeaveBalance } from '@/api/hr'
import deErrors from '../../../../../locales/de/errors.json'
import deHr from '../../../../../locales/de/hr.json'
import {
  applyCarryoverBalanceUpdate,
  parseAllowanceDays,
  parseAnnualLeaveDaysFromForm,
  leaveDaysInputValue,
  parseCarryoverDays,
  useEmployeeTableActions,
  validateAndBuildCreatePayload,
} from './useEmployeeTableActions'
import { masterDraftFromEmployee } from './employee-detail-drafts'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const dummyEmployee: Employee = {
  id: 'emp-1',
  name: 'Ada Lovelace',
  role: 'MECHANIC',
  plannable: true,
  isActive: true,
  sortOrder: 0,
  motherLanguageCode: 'en-US',
  hiredOn: '2024-03-01',
  annualLeaveMinutes: 12875,
  carryoverMinutes: 1545,
  averageWorkdayMinutes: 515,
  leaveCountry: 'AT',
  leaveEntitlementMonths: 12,
  leaveRaiseMinutes: null,
  leaveBalanceYear: 2025,
  remainingLeaveMinutes: 11330,
  entitledLeaveMinutes: 11330,
  createdAt: '2024-03-01T00:00:00.000Z',
  updatedAt: '2024-03-01T00:00:00.000Z',
}

describe('useEmployeeTableActions pure helpers', () => {
  describe('parseAnnualLeaveDaysFromForm', () => {
    it('returns undefined when days are empty', () => {
      expect(parseAnnualLeaveDaysFromForm('  ')).toBeUndefined()
    })

    it('parses days without converting to minutes', () => {
      expect(parseAnnualLeaveDaysFromForm('25')).toBe(25)
      expect(parseAnnualLeaveDaysFromForm('12.5')).toBe(12.5)
    })

    it('throws error for negative or invalid days', () => {
      expect(() => parseAnnualLeaveDaysFromForm('-2')).toThrow(deHr.employees.validation.leaveDaysNonNegative)
      expect(() => parseAnnualLeaveDaysFromForm('abc')).toThrow(deHr.employees.validation.leaveDaysNonNegative)
    })
  })

  describe('parseAllowanceDays', () => {
    it('parses valid positive number', () => {
      expect(parseAllowanceDays('25')).toBe(25)
      expect(parseAllowanceDays(' 12.5 ')).toBe(12.5)
    })

    it('throws error for negative or invalid values', () => {
      expect(() => parseAllowanceDays('-1')).toThrow(deHr.employees.validation.leaveDaysNonNegative)
      expect(() => parseAllowanceDays('abc')).toThrow(deHr.employees.validation.leaveDaysNonNegative)
    })
  })

  describe('parseCarryoverDays', () => {
    it('parses valid non-negative day values', () => {
      expect(parseCarryoverDays('0')).toBe(0)
      expect(parseCarryoverDays(' 3.5 ')).toBe(3.5)
    })

    it('throws error for negative, empty or invalid values', () => {
      expect(() => parseCarryoverDays('-5')).toThrow(deHr.employees.validation.carryoverNonNegative)
      expect(() => parseCarryoverDays('')).toThrow(deHr.employees.validation.carryoverNonNegative)
      expect(() => parseCarryoverDays('abc')).toThrow(deHr.employees.validation.carryoverNonNegative)
    })
  })

  describe('leaveDaysInputValue', () => {
    it('shows minutes as days with one decimal', () => {
      expect(leaveDaysInputValue(12875, 515)).toBe('25')
      expect(leaveDaysInputValue(9960, 480)).toBe('20.8')
    })

    it('is empty while the workday is unknown', () => {
      expect(leaveDaysInputValue(9960, 0)).toBe('')
    })
  })

  describe('applyCarryoverBalanceUpdate', () => {
    it('updates carryover, balance year, and recalculates remainingLeaveMinutes with delta', () => {
      const updated = applyCarryoverBalanceUpdate(dummyEmployee, {
        carryoverMinutes: 2060,
        year: 2026,
      })

      // Delta is 2060 - 1545 = 515
      expect(updated.carryoverMinutes).toBe(2060)
      expect(updated.leaveBalanceYear).toBe(2026)
      expect(updated.remainingLeaveMinutes).toBe(11330 + 515)
    })
  })

  describe('validateAndBuildCreatePayload', () => {
    it('validates required name', () => {
      expect(() =>
        validateAndBuildCreatePayload(
          {
            name: '  ',
            role: 'MECHANIC',
            plannable: true,
            sortOrder: '0',
            motherLanguageCode: '',
            hiredOn: '',
            annualLeaveDays: '',
          },
          true,
        ),
      ).toThrow(deHr.employees.validation.nameRequired)
    })

    it('validates sort order', () => {
      expect(() =>
        validateAndBuildCreatePayload(
          {
            name: 'Valid Name',
            role: 'MECHANIC',
            plannable: true,
            sortOrder: '-1',
            motherLanguageCode: '',
            hiredOn: '',
            annualLeaveDays: '',
          },
          true,
        ),
      ).toThrow(deHr.employees.validation.sortOrderNonNegative)
    })

    it('constructs payload with HR fields when hasHrEditAccess is true', () => {
      const payload = validateAndBuildCreatePayload(
        {
          name: 'Jane Doe',
          role: 'SERVICE_ADVISOR',
          sortOrder: '2',
          motherLanguageCode: 'es',
          hiredOn: '2024-01-01',
          annualLeaveDays: '20',
        },
        true,
      )

      expect(payload).toEqual({
        name: 'Jane Doe',
        role: 'SERVICE_ADVISOR',
        sortOrder: 2,
        isActive: true,
        motherLanguageCode: 'es',
        hiredOn: '2024-01-01',
        annualLeaveDays: 20,
      })
    })

    it('omits HR fields when hasHrEditAccess is false', () => {
      const payload = validateAndBuildCreatePayload(
        {
          name: 'Jane Doe',
          role: 'SERVICE_ADVISOR',
          sortOrder: '2',
          motherLanguageCode: '',
          hiredOn: '2024-01-01',
          annualLeaveDays: '20',
        },
        false,
      )

      expect(payload).toEqual({
        name: 'Jane Doe',
        role: 'SERVICE_ADVISOR',
        sortOrder: 2,
        isActive: true,
        motherLanguageCode: null,
      })
      expect(payload).not.toHaveProperty('hiredOn')
      expect(payload).not.toHaveProperty('annualLeaveDays')
    })
  })
})

describe('useEmployeeTableActions hook', () => {
  it('handles delete employee correctly', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ deleted: true })
    const { result } = renderHook(() =>
      useEmployeeTableActions({
        createMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<
          typeof useCreateEmployee
        >,
        updateMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<
          typeof useUpdateEmployee
        >,
        deleteMutation: { mutateAsync, isPending: false } as unknown as ReturnType<
          typeof useDeleteEmployee
        >,
        patchLeaveBalanceMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<
          typeof usePatchLeaveBalance
        >,
        hasHrEditAccess: true,
        selectedEmployee: null,
        setSelectedEmployee: vi.fn(),
        formState: {
          name: '',
          role: 'MECHANIC',
          plannable: true,
          sortOrder: '0',
          motherLanguageCode: '',
          hiredOn: '',
          annualLeaveDays: '',
        },
        setFormState: vi.fn(),
        onCreateOpenChange: vi.fn(),
        sheetAllowanceDays: '',
        sheetAvgMinutes: 480,
        carryoverDays: '0',
        setCarryoverDays: vi.fn(),
      }),
    )

    await act(async () => {
      await result.current.handleDelete('emp-1')
    })

    expect(mutateAsync).toHaveBeenCalledWith('emp-1')
  })

  it('explains a delete blocked by linked records (409) instead of the generic conflict text', async () => {
    const deleteMutateAsync = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('Conflict'), { status: 409, data: { message: 'Conflict' } }))
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'id')
    const { result } = renderHook(() =>
      useEmployeeTableActions({
        createMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof useCreateEmployee>,
        updateMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof useUpdateEmployee>,
        deleteMutation: { mutateAsync: deleteMutateAsync, isPending: false } as unknown as ReturnType<
          typeof useDeleteEmployee
        >,
        patchLeaveBalanceMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<
          typeof usePatchLeaveBalance
        >,
        hasHrEditAccess: true,
        selectedEmployee: null,
        setSelectedEmployee: vi.fn(),
        formState: { name: '', role: 'MECHANIC', sortOrder: '0', motherLanguageCode: '', hiredOn: '', annualLeaveDays: '' },
        setFormState: vi.fn(),
        onCreateOpenChange: vi.fn(),
        sheetAllowanceDays: '',
        sheetAvgMinutes: 480,
        carryoverDays: '0',
        setCarryoverDays: vi.fn(),
      }),
    )

    await act(async () => {
      await result.current.handleDelete('emp-2')
    })

    expect(errorSpy).toHaveBeenCalledWith(deHr.employees.toast.deleteBlocked, undefined)
  })

  function renderCreateHook(formState: Partial<Parameters<typeof validateAndBuildCreatePayload>[0]>, createMutateAsync = vi.fn()) {
    return renderHook(() =>
      useEmployeeTableActions({
        createMutation: { mutateAsync: createMutateAsync, isPending: false } as unknown as ReturnType<typeof useCreateEmployee>,
        updateMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof useUpdateEmployee>,
        deleteMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof useDeleteEmployee>,
        patchLeaveBalanceMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<
          typeof usePatchLeaveBalance
        >,
        hasHrEditAccess: true,
        selectedEmployee: null,
        setSelectedEmployee: vi.fn(),
        formState: { name: 'Ada', role: 'MECHANIC', sortOrder: '0', motherLanguageCode: '', hiredOn: '', annualLeaveDays: '', ...formState },
        setFormState: vi.fn(),
        onCreateOpenChange: vi.fn(),
        sheetAllowanceDays: '',
        sheetAvgMinutes: 480,
        carryoverDays: '0',
        setCarryoverDays: vi.fn(),
      }),
    )
  }

  it('AUT-1407: a whitespace-only name sets the field error and sends no request', async () => {
    const mutateAsync = vi.fn()
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'id')
    errorSpy.mockClear()
    const { result } = renderCreateHook({ name: '   ' }, mutateAsync)

    await act(async () => {
      await result.current.handleCreate()
    })

    expect(result.current.nameError).toBe(deHr.employees.validation.nameRequired)
    expect(mutateAsync).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()

    act(() => result.current.clearNameError())
    expect(result.current.nameError).toBeNull()
  })

  it.each([
    ['sortOrder', { sortOrder: '-1' }, deHr.employees.validation.sortOrderNonNegative],
    ['annualLeaveDays', { annualLeaveDays: '-1' }, deHr.employees.validation.leaveDaysNonNegative],
  ])('AUT-1407: a bad %s toasts its own text, not the generic failure', async (_field, formState, message) => {
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'id')
    errorSpy.mockClear()
    const { result } = renderCreateHook(formState)

    await act(async () => {
      await result.current.handleCreate()
    })

    expect(errorSpy).toHaveBeenCalledWith(message)
  })

  function renderDeleteHook(deleteMutateAsync: ReturnType<typeof vi.fn>, updateMutateAsync = vi.fn()) {
    return renderHook(() =>
      useEmployeeTableActions({
        createMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof useCreateEmployee>,
        updateMutation: { mutateAsync: updateMutateAsync, isPending: false } as unknown as ReturnType<
          typeof useUpdateEmployee
        >,
        deleteMutation: { mutateAsync: deleteMutateAsync, isPending: false } as unknown as ReturnType<
          typeof useDeleteEmployee
        >,
        patchLeaveBalanceMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<
          typeof usePatchLeaveBalance
        >,
        hasHrEditAccess: true,
        selectedEmployee: null,
        setSelectedEmployee: vi.fn(),
        formState: { name: '', role: 'MECHANIC', sortOrder: '0', motherLanguageCode: '', hiredOn: '', annualLeaveDays: '' },
        setFormState: vi.fn(),
        onCreateOpenChange: vi.fn(),
        sheetAllowanceDays: '',
        sheetAvgMinutes: 480,
        carryoverDays: '0',
        setCarryoverDays: vi.fn(),
      }),
    )
  }

  const workshopOrdersConflict = (isActive: 'true' | 'false') =>
    Object.assign(new Error('Conflict'), {
      status: 409,
      data: { code: 'EMPLOYEE_HAS_WORKSHOP_ORDERS', employeeName: 'Lukas Hofer', count: '4', isActive },
    })

  it('names the employee and the count when delete is blocked by workshop orders', async () => {
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'id')
    const { result } = renderDeleteHook(vi.fn().mockRejectedValue(workshopOrdersConflict('false')))

    await act(async () => {
      await result.current.handleDelete('emp-1')
    })

    expect(errorSpy).toHaveBeenCalledWith(
      'Lukas Hofer hat Werkstattaufträge (4) und kann nicht gelöscht werden.',
      undefined,
    )
  })

  it('offers Deaktivieren on the blocked-delete toast while the employee is still active', async () => {
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'id')
    const updateMutateAsync = vi.fn().mockResolvedValue({})
    const { result } = renderDeleteHook(vi.fn().mockRejectedValue(workshopOrdersConflict('true')), updateMutateAsync)

    await act(async () => {
      await result.current.handleDelete('emp-1')
    })

    const options = errorSpy.mock.calls.at(-1)?.[1] as { action: { label: string; onClick: () => void } }
    expect(options.action.label).toBe(deHr.employees.deactivate)
    await act(async () => {
      options.action.onClick()
    })
    expect(updateMutateAsync).toHaveBeenCalledWith({ id: 'emp-1', data: { isActive: false } })
  })

  function renderAccountHook(updateMutateAsync: ReturnType<typeof vi.fn>, setSelectedEmployee = vi.fn()) {
    return renderHook(() =>
      useEmployeeTableActions({
        createMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof useCreateEmployee>,
        updateMutation: { mutateAsync: updateMutateAsync, isPending: false } as unknown as ReturnType<
          typeof useUpdateEmployee
        >,
        deleteMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof useDeleteEmployee>,
        patchLeaveBalanceMutation: { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<
          typeof usePatchLeaveBalance
        >,
        hasHrEditAccess: true,
        selectedEmployee: { ...dummyEmployee, userId: null },
        setSelectedEmployee,
        formState: {
          name: '',
          role: 'MECHANIC',
          plannable: true,
          sortOrder: '0',
          motherLanguageCode: '',
          hiredOn: '',
          annualLeaveDays: '',
        },
        setFormState: vi.fn(),
        onCreateOpenChange: vi.fn(),
        sheetAllowanceDays: '',
        sheetAvgMinutes: 480,
        carryoverDays: '0',
        setCarryoverDays: vi.fn(),
      }),
    )
  }

  it('drops the old account e-mail and name when switching to another account', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    const setSelectedEmployee = vi.fn()
    const { result } = renderAccountHook(mutateAsync, setSelectedEmployee)

    await act(async () => {
      await result.current.handleSaveMaster({
        ...masterDraftFromEmployee({ ...dummyEmployee, userId: 'user-a' }),
        userId: 'user-b',
      })
    })

    const updater = setSelectedEmployee.mock.calls[0][0] as (current: Employee | null) => Employee | null
    const next = updater({ ...dummyEmployee, userId: 'user-a', userEmail: 'a@example.com', userDisplayName: 'A' })
    expect(next).toMatchObject({ userId: 'user-b', userEmail: null, userDisplayName: null })
  })

  it('links the account and reports success', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    const setSelectedEmployee = vi.fn()
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => 'id')
    const { result } = renderAccountHook(mutateAsync, setSelectedEmployee)

    await act(async () => {
      await result.current.handleSaveMaster({ ...masterDraftFromEmployee(dummyEmployee), userId: 'user-1' })
    })

    expect(mutateAsync).toHaveBeenCalledWith({ id: 'emp-1', data: { userId: 'user-1' } })
    expect(successSpy).toHaveBeenCalledWith(deHr.employees.toast.accountLinked)
    const updater = setSelectedEmployee.mock.calls[0][0] as (current: Employee | null) => Employee | null
    expect(updater({ ...dummyEmployee, userId: null })?.userId).toBe('user-1')
  })

  it('shows the translated domain error when the account is already linked (409)', async () => {
    const mutateAsync = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('conflict'), { status: 409, data: { code: 'EMPLOYEE_USER_ALREADY_LINKED' } }))
    const setSelectedEmployee = vi.fn()
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'id')
    const { result } = renderAccountHook(mutateAsync, setSelectedEmployee)

    await act(async () => {
      await result.current.handleSaveMaster({ ...masterDraftFromEmployee(dummyEmployee), userId: 'user-1' })
    })

    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining(deErrors.codes.EMPLOYEE_USER_ALREADY_LINKED))
    expect(setSelectedEmployee).not.toHaveBeenCalled()
    expect(result.current.accountError).toContain(deErrors.codes.EMPLOYEE_USER_ALREADY_LINKED)
  })

  it('does nothing when no master data field changed', async () => {
    const mutateAsync = vi.fn()
    const { result } = renderAccountHook(mutateAsync)

    await act(async () => {
      await result.current.handleSaveMaster(masterDraftFromEmployee(dummyEmployee))
    })

    expect(mutateAsync).not.toHaveBeenCalled()
  })
  it('saves several master data fields in one request with the generic message', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    const setSelectedEmployee = vi.fn()
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => 'id')
    const { result } = renderAccountHook(mutateAsync, setSelectedEmployee)

    await act(async () => {
      await result.current.handleSaveMaster({
        ...masterDraftFromEmployee(dummyEmployee),
        name: '  Ada L.  ',
        role: 'PARTS_CLERK',
        plannable: false, // the form follows the new role's default
      })
    })

    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(mutateAsync).toHaveBeenCalledWith({ id: 'emp-1', data: { name: 'Ada L.', role: 'PARTS_CLERK' } })
    expect(successSpy).toHaveBeenCalledWith(deHr.employees.toast.updated)
  })

  it('rejects an empty name without a request', async () => {
    const mutateAsync = vi.fn()
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'id')
    const { result } = renderAccountHook(mutateAsync)
    let saved = true

    await act(async () => {
      saved = await result.current.handleSaveMaster({ ...masterDraftFromEmployee(dummyEmployee), name: '   ' })
    })

    expect(saved).toBe(false)
    expect(mutateAsync).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith(deHr.employees.validation.nameRequired)
  })

  it('keeps the draft and shows no account error when a non-account save fails', async () => {
    const mutateAsync = vi.fn().mockRejectedValue(new Error('boom'))
    vi.spyOn(toast, 'error').mockImplementation(() => 'id')
    const setSelectedEmployee = vi.fn()
    const { result } = renderAccountHook(mutateAsync, setSelectedEmployee)
    let saved = true

    await act(async () => {
      saved = await result.current.handleSaveMaster({ ...masterDraftFromEmployee(dummyEmployee), role: 'PARTS_CLERK' })
    })

    expect(saved).toBe(false)
    expect(setSelectedEmployee).not.toHaveBeenCalled()
    expect(result.current.accountError).toBeNull()
  })

describe('useEmployeeTableActions role change away from mechanic (AUT-3050)', () => {
  const toSales = { ...masterDraftFromEmployee(dummyEmployee), role: 'SALES' as const, plannable: false }

  async function saveAsSales(mutateAsync: ReturnType<typeof vi.fn>, draft: ReturnType<typeof masterDraftFromEmployee> = toSales) {
    const requestDeactivate = vi.fn()
    const requestRoleChange = vi.fn()
    const view = renderAccountHook(mutateAsync, vi.fn())
    await act(async () => {
      await view.result.current.handleSaveMaster(draft, requestDeactivate, vi.fn(), requestRoleChange)
    })
    return { ...view, requestDeactivate, requestRoleChange }
  }

  it('AUT-3066: asks before plannable is switched off and saves it with the handover', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    const off = { ...masterDraftFromEmployee(dummyEmployee), plannable: false }
    const { result, requestRoleChange } = await saveAsSales(mutateAsync, off)
    expect(requestRoleChange).toHaveBeenCalled()
    expect(result.current.pendingUnplanOnly).toBe(true)
    expect(mutateAsync).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.confirmRoleChange('emp-1', 'emp-2')
    })

    expect(mutateAsync).toHaveBeenCalledWith({ id: 'emp-1', data: { plannable: false, reassignOpenOrdersTo: 'emp-2' } })
  })

  it('AUT-3066: a mechanic who becomes a plannable apprentice is saved without the dialog', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    const apprentice = { ...masterDraftFromEmployee(dummyEmployee), role: 'APPRENTICE' as const, plannable: true }
    const { requestRoleChange } = await saveAsSales(mutateAsync, apprentice)

    expect(requestRoleChange).not.toHaveBeenCalled()
    expect(mutateAsync).toHaveBeenCalledWith({ id: 'emp-1', data: { role: 'APPRENTICE', plannable: true } })
  })

  it('asks first and saves the role together with the handover', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    const { result, requestRoleChange } = await saveAsSales(mutateAsync)
    expect(requestRoleChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'emp-1', role: 'MECHANIC' }))
    expect(mutateAsync).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.confirmRoleChange('emp-1', 'emp-2')
    })

    expect(mutateAsync).toHaveBeenCalledWith({ id: 'emp-1', data: { role: 'SALES', reassignOpenOrdersTo: 'emp-2' } })
  })

  it('saves a handover per site with the role change', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    const { result } = await saveAsSales(mutateAsync)
    const bySite = [{ siteId: 'wien', mechanicId: 'emp-2' }]

    await act(async () => {
      await result.current.confirmRoleChange('emp-1', bySite)
    })

    expect(mutateAsync).toHaveBeenCalledWith({ id: 'emp-1', data: { role: 'SALES', reassignOpenOrdersBySite: bySite } })
  })

  it('shows the server refusal while labor time is running', async () => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => 'id')
    const mutateAsync = vi.fn().mockRejectedValue({
      data: { code: 'EMPLOYEE_LABOR_RUNNING', employeeName: 'Ada Lovelace' },
      status: 409,
    })
    const { result } = await saveAsSales(mutateAsync)

    await act(async () => {
      await result.current.confirmRoleChange('emp-1')
    })

    expect(error).toHaveBeenCalledWith(
      deErrors.codes.EMPLOYEE_LABOR_RUNNING.replace('{{employeeName}}', 'Ada Lovelace'),
    )
  })

  it('sends role change and deactivation in one request without an undo', async () => {
    const success = vi.spyOn(toast, 'success').mockImplementation(() => 'id')
    const mutateAsync = vi.fn().mockResolvedValue({ reassignedOrderIds: ['o1'] })
    const { result, requestDeactivate, requestRoleChange } = await saveAsSales(mutateAsync, {
      ...toSales,
      isActive: false,
    })
    expect(requestDeactivate).toHaveBeenCalled()
    expect(requestRoleChange).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.confirmDeactivate('emp-1', null)
    })

    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(mutateAsync).toHaveBeenCalledWith({
      id: 'emp-1',
      data: { role: 'SALES', isActive: false, reassignOpenOrdersTo: null },
    })
    expect(success).toHaveBeenLastCalledWith(deHr.employees.toast.deactivated, undefined)
  })
})

})

describe('useEmployeeTableActions handleDeactivate', () => {
  function setup(mutateAsync: ReturnType<typeof vi.fn>) {
    return renderHook(() =>
      useEmployeeTableActions({
        createMutation: { mutateAsync: vi.fn() } as unknown as ReturnType<typeof useCreateEmployee>,
        updateMutation: { mutateAsync } as unknown as ReturnType<typeof useUpdateEmployee>,
        deleteMutation: { mutateAsync: vi.fn() } as unknown as ReturnType<typeof useDeleteEmployee>,
        patchLeaveBalanceMutation: { mutateAsync: vi.fn() } as unknown as ReturnType<
          typeof usePatchLeaveBalance
        >,
        hasHrEditAccess: true,
        selectedEmployee: null,
        setSelectedEmployee: vi.fn(),
        formState: { ...dummyFormState },
        setFormState: vi.fn(),
        onCreateOpenChange: vi.fn(),
        sheetAllowanceDays: '',
        sheetAvgMinutes: 480,
        carryoverDays: '0',
        setCarryoverDays: vi.fn(),
      }),
    )
  }

  const dummyFormState = {
    name: '',
    role: 'MECHANIC' as const,
    sortOrder: '0',
    motherLanguageCode: '',
    hiredOn: '',
    annualLeaveMinutes: '',
    annualLeaveDays: '',
  }

  it('deactivates and offers an undo that reactivates', async () => {
    vi.mocked(toast.success).mockClear()
    const mutateAsync = vi.fn().mockResolvedValue({})
    const { result } = setup(mutateAsync)

    await act(async () => {
      await result.current.handleDeactivate('emp-1')
    })

    expect(mutateAsync).toHaveBeenCalledWith({ id: 'emp-1', data: { isActive: false } })
    const [message, options] = vi.mocked(toast.success).mock.calls[0] as [
      string,
      { action: { label: string; onClick: () => void } },
    ]
    expect(message).toBe(deHr.employees.toast.deactivated)
    expect(options.action.label).toBe(deHr.employees.toast.undo)

    await act(async () => {
      options.action.onClick()
    })
    expect(mutateAsync).toHaveBeenLastCalledWith({ id: 'emp-1', data: { isActive: true } })
  })

  it.each([
    ['all orders come back', 3, 'Florian', deHr.employees.toast.activatedRestored_other.replace('{{count}}', '3')],
    [
      'names count and new mechanic for orders that moved on',
      1,
      'Florian',
      deHr.employees.toast.activatedKept_other.replace('{{count}}', '2').replace('{{name}}', 'Florian'),
    ],
    [
      'stays generic without the mechanic name',
      1,
      undefined,
      deHr.employees.toast.activatedKeptOther_other.replace('{{count}}', '2'),
    ],
  ])('undo of a handover: %s', async (_label, restoredOrderCount, name, expected) => {
    vi.mocked(toast.success).mockClear()
    const orderIds = ['o1', 'o2', 'o3']
    const mutateAsync = vi
      .fn()
      .mockResolvedValueOnce({ reassignedOrderIds: orderIds })
      .mockResolvedValueOnce({ restoredOrderCount })
    const { result } = setup(mutateAsync)

    await act(async () => {
      await result.current.handleDeactivate('emp-1', 'emp-2', name)
    })
    const [, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, { action: { onClick: () => void } }]
    await act(async () => {
      options.action.onClick()
    })

    expect(mutateAsync).toHaveBeenLastCalledWith({
      id: 'emp-1',
      data: { isActive: true, restoreOrderIds: orderIds, restoreFromMechanicId: 'emp-2' },
    })
    expect(vi.mocked(toast.success).mock.calls.at(-1)?.[0]).toBe(expected)
  })

  it('undo of a cleared assignment restores from null', async () => {
    vi.mocked(toast.success).mockClear()
    const mutateAsync = vi
      .fn()
      .mockResolvedValueOnce({ reassignedOrderIds: ['o1'] })
      .mockResolvedValueOnce({ restoredOrderCount: 1 })
    const { result } = setup(mutateAsync)

    await act(async () => {
      await result.current.handleDeactivate('emp-1', null)
    })
    const [, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, { action: { onClick: () => void } }]
    await act(async () => {
      options.action.onClick()
    })

    expect(mutateAsync).toHaveBeenLastCalledWith({
      id: 'emp-1',
      data: { isActive: true, restoreOrderIds: ['o1'], restoreFromMechanicId: null },
    })
  })

  it('undo after the employee was deleted meanwhile shows an error and does not reactivate', async () => {
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.error).mockClear()
    const mutateAsync = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Not found'))
    const { result } = setup(mutateAsync)

    await act(async () => {
      await result.current.handleDeactivate('emp-1')
    })
    const [, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, { action: { onClick: () => void } }]
    await act(async () => {
      options.action.onClick()
    })

    expect(toast.error).toHaveBeenCalledWith(deHr.employees.toast.updateStatusFailed)
    expect(vi.mocked(toast.success).mock.calls.map(([message]) => message)).not.toContain(deHr.employees.toast.activated)
  })

  it.each([
    ['hands open orders to a mechanic', 'emp-2', { isActive: false, reassignOpenOrdersTo: 'emp-2' }],
    ['clears the assignment', null, { isActive: false, reassignOpenOrdersTo: null }],
  ])('%s when deactivating', async (_label, reassignTo, data) => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    const { result } = setup(mutateAsync)

    await act(async () => {
      await result.current.handleDeactivate('emp-1', reassignTo)
    })

    expect(mutateAsync).toHaveBeenCalledWith({ id: 'emp-1', data })
  })

  it('AUT-3044: hands over per site and undoes with the same entries', async () => {
    vi.mocked(toast.success).mockClear()
    const bySite = [{ siteId: 'wien', mechanicId: 'emp-2' }]
    const mutateAsync = vi.fn().mockResolvedValue({ reassignedOrderIds: ['o1'] })
    const { result } = setup(mutateAsync)

    await act(async () => {
      await result.current.handleDeactivate('emp-1', bySite)
    })
    expect(mutateAsync).toHaveBeenLastCalledWith({
      id: 'emp-1',
      data: { isActive: false, reassignOpenOrdersBySite: bySite },
    })
    const [, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, { action: { onClick: () => void } }]
    await act(async () => {
      options.action.onClick()
    })

    expect(mutateAsync).toHaveBeenLastCalledWith({
      id: 'emp-1',
      data: { isActive: true, restoreOrderIds: ['o1'], restoreFromBySite: bySite },
    })
  })

  it('shows an error toast and no undo when deactivating fails', async () => {
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.error).mockClear()
    const { result } = setup(vi.fn().mockRejectedValue(new Error('boom')))

    await act(async () => {
      await result.current.handleDeactivate('emp-1')
    })

    expect(toast.error).toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })
})
