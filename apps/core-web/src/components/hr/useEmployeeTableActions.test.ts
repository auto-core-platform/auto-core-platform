import { renderHook, act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import type { Employee, useCreateEmployee, useDeleteEmployee, useUpdateEmployee } from '@/api/employees'
import type { usePatchLeaveBalance } from '@/api/hr'
import deHr from '../../../../../locales/de/hr.json'
import {
  applyCarryoverBalanceUpdate,
  parseAllowanceDays,
  parseAnnualLeaveMinutesFromForm,
  parseCarryoverMinutes,
  useEmployeeTableActions,
  validateAndBuildCreatePayload,
} from './useEmployeeTableActions'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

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
        carryoverMinutes: '0',
        setCarryoverMinutes: vi.fn(),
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
