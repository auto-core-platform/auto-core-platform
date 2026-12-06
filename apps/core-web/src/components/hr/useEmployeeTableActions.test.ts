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
  parseAnnualLeaveMinutesFromForm,
  parseCarryoverMinutes,
  useEmployeeTableActions,
  validateAndBuildCreatePayload,
} from './useEmployeeTableActions'

const dummyEmployee: Employee = {
  id: 'emp-1',
  name: 'Ada Lovelace',
  role: 'MECHANIC',
  isActive: true,
  sortOrder: 0,
  motherLanguageCode: 'en-US',
  hiredOn: '2024-03-01',
  annualLeaveMinutes: 12875,
  carryoverMinutes: 1545,
  leaveBalanceYear: 2025,
  remainingLeaveMinutes: 11330,
  createdAt: '2024-03-01T00:00:00.000Z',
  updatedAt: '2024-03-01T00:00:00.000Z',
}

describe('useEmployeeTableActions pure helpers', () => {
  describe('parseAnnualLeaveMinutesFromForm', () => {
    it('returns undefined when neither days nor minutes are provided', () => {
      expect(parseAnnualLeaveMinutesFromForm('', '', 480)).toBeUndefined()
    })

    it('parses days into minutes using workday length', () => {
      expect(parseAnnualLeaveMinutesFromForm('', '10', 480)).toBe(4800)
    })

    it('throws error for negative or invalid days', () => {
      expect(() => parseAnnualLeaveMinutesFromForm('', '-2', 480)).toThrow(
        deHr.employees.validation.leaveDaysNonNegative,
      )
      expect(() => parseAnnualLeaveMinutesFromForm('', 'abc', 480)).toThrow(
        deHr.employees.validation.leaveDaysNonNegative,
      )
    })

    it('parses minutes when days are empty', () => {
      expect(parseAnnualLeaveMinutesFromForm('2400', '', 480)).toBe(2400)
    })

    it('throws error for negative or non-integer minutes', () => {
      expect(() => parseAnnualLeaveMinutesFromForm('-100', '', 480)).toThrow(
        deHr.employees.validation.leaveMinutesNonNegative,
      )
      expect(() => parseAnnualLeaveMinutesFromForm('12.5', '', 480)).toThrow(
        deHr.employees.validation.leaveMinutesNonNegative,
      )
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

  describe('parseCarryoverMinutes', () => {
    it('parses valid non-negative integer', () => {
      expect(parseCarryoverMinutes('0')).toBe(0)
      expect(parseCarryoverMinutes(' 1500 ')).toBe(1500)
    })

    it('throws error for negative or float values', () => {
      expect(() => parseCarryoverMinutes('-5')).toThrow(deHr.employees.validation.carryoverNonNegative)
      expect(() => parseCarryoverMinutes('12.5')).toThrow(deHr.employees.validation.carryoverNonNegative)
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
            sortOrder: '0',
            motherLanguageCode: '',
            hiredOn: '',
            annualLeaveMinutes: '',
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
            sortOrder: '-1',
            motherLanguageCode: '',
            hiredOn: '',
            annualLeaveMinutes: '',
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
          annualLeaveMinutes: '',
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
        annualLeaveMinutes: 20 * 480,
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
          annualLeaveMinutes: '500',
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
      expect(payload).not.toHaveProperty('annualLeaveMinutes')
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
          sortOrder: '0',
          motherLanguageCode: '',
          hiredOn: '',
          annualLeaveMinutes: '',
          annualLeaveDays: '',
        },
        setFormState: vi.fn(),
        onCreateOpenChange: vi.fn(),
        sheetAllowanceDays: '',
        sheetAvgMinutes: 480,
        carryoverMinutes: '0',
        setCarryoverMinutes: vi.fn(),
      }),
    )

    await act(async () => {
      await result.current.handleDelete('emp-1')
    })

    expect(mutateAsync).toHaveBeenCalledWith('emp-1')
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
          sortOrder: '0',
          motherLanguageCode: '',
          hiredOn: '',
          annualLeaveMinutes: '',
          annualLeaveDays: '',
        },
        setFormState: vi.fn(),
        onCreateOpenChange: vi.fn(),
        sheetAllowanceDays: '',
        sheetAvgMinutes: 480,
        carryoverMinutes: '0',
        setCarryoverMinutes: vi.fn(),
      }),
    )
  }

  it('links the account and reports success', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    const setSelectedEmployee = vi.fn()
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => 'id')
    const { result } = renderAccountHook(mutateAsync, setSelectedEmployee)

    await act(async () => {
      await result.current.handleAccountChange('user-1')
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
      await result.current.handleAccountChange('user-1')
    })

    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining(deErrors.codes.EMPLOYEE_USER_ALREADY_LINKED))
    expect(setSelectedEmployee).not.toHaveBeenCalled()
    expect(result.current.accountError).toContain(deErrors.codes.EMPLOYEE_USER_ALREADY_LINKED)
  })

  it('does nothing when the account did not change', async () => {
    const mutateAsync = vi.fn()
    const { result } = renderAccountHook(mutateAsync)

    await act(async () => {
      await result.current.handleAccountChange(null)
    })

    expect(mutateAsync).not.toHaveBeenCalled()
  })
})
