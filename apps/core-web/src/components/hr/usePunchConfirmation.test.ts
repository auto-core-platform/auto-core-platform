import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { registerGermanUiForTests } from '@/test/german-ui'
import { usePunchConfirmation } from './usePunchConfirmation'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

registerGermanUiForTests()

const response = (type: 'CLOCK_IN' | 'PAUSE' | 'DOCTOR' | 'CLOCK_OUT') =>
  ({ state: 'CLOCKED_IN', event: { type, occurredAt: '2026-12-08T11:01:00.000Z' } }) as never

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

  it('prefixes the employee name for someone else', () => {
    const { result } = renderHook(() => usePunchConfirmation('Europe/Vienna'))
    result.current(response('PAUSE'), 'Lukas Hofer')
    expect(toast.success).toHaveBeenCalledWith('Lukas Hofer: Pause ab 12:01')
  })
})
