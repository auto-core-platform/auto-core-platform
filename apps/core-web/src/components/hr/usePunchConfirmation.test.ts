import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import type { PunchResponse } from '@/api/hr'

import { changeUiLanguage } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { usePunchConfirmation } from './usePunchConfirmation'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

registerGermanUiForTests()

const response = (type: PunchResponse['event']['type']): PunchResponse => ({
  state: 'CLOCKED_IN',
  event: {
    id: 'evt-1',
    employeeId: 'emp-1',
    type,
    source: 'SELF',
    occurredAt: '2026-12-08T11:01:00.000Z',
    createdAt: '2026-12-08T11:01:00.000Z',
    voided: false,
    needsReview: false,
  },
})

describe('usePunchConfirmation', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['CLOCK_IN', 'Eingestempelt um 12:01'],
    ['PAUSE', 'Pause ab 12:01'],
    ['DOCTOR', 'Arzt ab 12:01'],
    ['CLOCK_OUT', 'Ausgestempelt um 12:01'],
  ] as const)('confirms %s with the local time', (type, text) => {
    const { result } = renderHook(() => usePunchConfirmation('Europe/Vienna'))
    result.current(response(type))
    expect(toast.success).toHaveBeenCalledWith(text)
  })

  it('names the paused task in the receipt (AUT-2319)', async () => {
    const { result } = renderHook(() => usePunchConfirmation('Europe/Vienna'))
    result.current({ ...response('CLOCK_OUT'), pausedTasks: [{ id: 't-1', title: 'Bremsbeläge vorne' }] })
    expect(toast.success).toHaveBeenCalledWith('Ausgestempelt um 12:01 · Aufgabe Bremsbeläge vorne pausiert')
    await changeUiLanguage('en')
    try {
      result.current({ ...response('PAUSE'), pausedTasks: [{ id: 't-1', title: 'Brakes' }, { id: 't-2', title: 'Oil' }] })
      expect(toast.success).toHaveBeenLastCalledWith('Pause from 12:01 · tasks Brakes, Oil paused')
    } finally {
      await changeUiLanguage('de')
    }
  })

  it('prefixes the employee name for someone else', () => {
    const { result } = renderHook(() => usePunchConfirmation('Europe/Vienna'))
    result.current(response('PAUSE'), 'Lukas Hofer')
    expect(toast.success).toHaveBeenCalledWith('Lukas Hofer: Pause ab 12:01')
  })

  it.each([
    ['CLOCK_IN', 'Clocked in at 12:01'],
    ['PAUSE', 'Pause from 12:01'],
    ['DOCTOR', 'Doctor from 12:01'],
    ['CLOCK_OUT', 'Clocked out at 12:01'],
  ] as const)('confirms %s in English', async (type, text) => {
    await changeUiLanguage('en')
    try {
      const { result } = renderHook(() => usePunchConfirmation('Europe/Vienna'))
      result.current(response(type))
      expect(toast.success).toHaveBeenCalledWith(text)
    } finally {
      await changeUiLanguage('de')
    }
  })
})
