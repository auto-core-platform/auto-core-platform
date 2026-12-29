import { act, renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { useWorkshopOrderSchedule } from './useWorkshopOrderSchedule'

const mocks = vi.hoisted(() => ({ update: vi.fn() }))

vi.mock('@/api/workshop', () => ({
  useUpdateWorkshopOrder: () => ({ mutateAsync: mocks.update, isPending: false }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => null }))
vi.mock('@/features/actions/action-role-predicates', () => ({ canUpdateWorkshopOrder: () => true }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const DAY_MS = 24 * 60 * 60 * 1000

/** 10:00 UTC a week ahead: the same Vienna day in summer and winter. */
function inDays(days: number) {
  return `${new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10)}T10:00:00.000Z`
}

function order(status: string): WorkshopOrder {
  const start = inDays(7)
  return {
    id: 'order-1',
    order_number: 'WO-1',
    status,
    bayId: 'bay-1',
    scheduledStartAt: start,
    scheduledEndAt: new Date(Date.parse(start) + 90 * 60 * 1000).toISOString(),
    customer: { first_name: 'Alex', last_name: 'Example' },
  } as unknown as WorkshopOrder
}

const render = (status = 'SCHEDULED') => renderHook(() => useWorkshopOrderSchedule(order(status)))

describe('order page appointment change (AUT-4125)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.update.mockResolvedValue({})
  })

  it('confirms a new start time and asks about the customer', async () => {
    const { result } = render()
    await act(() => result.current.times.save('15:00', '16:30', result.current.times.endDate))
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(result.current.notice).toMatchObject({ orderId: 'order-1', orderNumber: 'WO-1' })
    act(() => result.current.closeNotice())
    expect(result.current.notice).toBeNull()
  })

  it('confirms a new date and asks about the customer', async () => {
    const { result } = render()
    await act(() => result.current.save(inDays(9).slice(0, 10)))
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(result.current.notice).toMatchObject({ orderId: 'order-1' })
  })

  it('only confirms when the start stays', async () => {
    const { result } = render()
    await act(() => result.current.times.save(result.current.times.start, '18:00', result.current.times.endDate))
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(result.current.notice).toBeNull()
  })

  it('neither confirms nor asks when saving fails', async () => {
    mocks.update.mockRejectedValue(new Error('nope'))
    const { result } = render()
    await act(() => result.current.times.save('15:00', '16:30', result.current.times.endDate))
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(result.current.notice).toBeNull()
  })
})
