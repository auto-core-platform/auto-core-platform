// @vitest-environment jsdom
import { renderHook, act, waitFor } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { PLANNER_MOVE_UNDO_MS, usePlannerPendingReschedule } from './usePlannerPendingReschedule'
import type { PlannerMove } from '@/components/workshop/planner/planner-reschedule-notice'
import * as workshopApi from '@/api/workshop'
import { toast } from 'sonner'

vi.mock('@/api/workshop')
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() } }))

describe('usePlannerPendingReschedule', () => {
  const mutateAsync = vi.fn()
  const t = ((key: string) => key) as never
  const booking = {
    orderId: 'order-1',
    orderNumber: 'WO-1',
    bayId: 'bay-0',
    scheduledStartAt: '2026-08-20T08:00:00.000Z',
    scheduledEndAt: '2026-08-20T10:00:00.000Z',
  }
  const context = { bookings: [booking] as never, bays: [{ id: 'bay-1', name: 'Bay 1' }], plannerTimezone: 'Europe/Vienna' }

  beforeEach(() => {
    vi.clearAllMocks()
    mutateAsync.mockResolvedValue({})
    vi.mocked(workshopApi.useUpdateWorkshopOrder).mockReturnValue({ mutateAsync } as never)
  })

  it('tracks pending order ids until mutation settles', async () => {
    let resolve!: () => void
    mutateAsync.mockReturnValue(new Promise<void>((r) => { resolve = r }))

    const { result } = renderHook(() => usePlannerPendingReschedule(t, context))

    act(() => {
      result.current.performReschedule(
        'order-1',
        'bay-1',
        '2026-08-21T11:00:00.000Z',
        3_600_000,
      )
    })

    expect(result.current.pendingMoves.has('order-1')).toBe(true)

    await act(async () => resolve())
    await waitFor(() => expect(result.current.pendingMoves.has('order-1')).toBe(false))

    expect(mutateAsync).toHaveBeenCalledWith({
      id: 'order-1',
      bayId: 'bay-1',
      scheduledStartAt: '2026-08-21T11:00:00.000Z',
      scheduledEndAt: '2026-08-21T12:00:00.000Z',
    })
  })

  it('AUT-2410: names the end day in the success toast when the end moves to the next day', async () => {
    const tTarget = ((key: string, options?: { target?: string }) => `${key} ${options?.target ?? ''}`) as never
    const { result } = renderHook(() => usePlannerPendingReschedule(tTarget, context))

    await act(async () => {
      await result.current.performReschedule('order-1', 'bay-1', '2026-08-20T08:00:00.000Z', 25 * 3_600_000)
    })

    expect(vi.mocked(toast.success).mock.calls[0]?.[0]).toMatch(/Bay 1, .*20\. Aug\. 2026 10:00 – .*21\. Aug\. 2026 11:00/)
  })

  it('AUT-2409: extends an overdue order from its stored start and undoes to its stored window', async () => {
    const overdue = {
      ...booking,
      orderId: 'order-53',
      occupancyKind: 'OVERDUE_ON_FLOOR',
      scheduledStartAt: '2026-12-09T07:00:00.000Z', // synthetic: today's opening
      scheduledEndAt: '2026-12-09T16:00:00.000Z', // synthetic: closing time
      plannedStartAt: '2026-12-08T08:00:00.000Z',
      overdueSince: '2026-12-08T10:00:00.000Z',
    }
    const { result } = renderHook(() => usePlannerPendingReschedule(t, { ...context, bookings: [overdue] as never }))
    const { storedWindow } = await import('@/components/workshop/planner/planner-extend')
    const { startIso } = storedWindow(overdue as never)

    await act(async () => {
      await result.current.performReschedule('order-53', 'bay-0', startIso, Date.parse('2026-12-09T08:30:00.000Z') - Date.parse(startIso))
    })

    expect(mutateAsync).toHaveBeenCalledWith({
      id: 'order-53',
      bayId: 'bay-0',
      scheduledStartAt: '2026-12-08T08:00:00.000Z',
      scheduledEndAt: '2026-12-09T08:30:00.000Z',
    })
    const options = vi.mocked(toast.success).mock.calls[0]?.[1] as unknown as { action: { onClick: () => void } }
    await act(async () => options.action.onClick())
    expect(mutateAsync).toHaveBeenLastCalledWith({
      id: 'order-53',
      bayId: 'bay-0',
      scheduledStartAt: '2026-12-08T08:00:00.000Z',
      scheduledEndAt: '2026-12-08T10:00:00.000Z',
    })
  })

  it('ignores duplicate drops while pending', async () => {
    mutateAsync.mockReturnValue(new Promise(() => {}))
    const { result } = renderHook(() => usePlannerPendingReschedule(t, context))

    act(() => {
      result.current.performReschedule('order-1', 'bay-1', '2026-08-21T11:00:00.000Z', 3_600_000)
    })
    await waitFor(() => expect(result.current.pendingMoves.has('order-1')).toBe(true))

    act(() => {
      result.current.performReschedule('order-1', 'bay-1', '2026-08-21T12:00:00.000Z', 3_600_000)
    })

    expect(mutateAsync).toHaveBeenCalledTimes(1)
  })

  it('toasts on failure', async () => {
    mutateAsync.mockRejectedValue(new Error('fail'))
    const { result } = renderHook(() => usePlannerPendingReschedule(t, context))

    await act(async () => {
      result.current.performReschedule('order-1', 'bay-1', '2026-08-21T11:00:00.000Z', 3_600_000)
    })

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('planner.page.rescheduleFailed'),
    )
  })

  it('runs the moved callback only after the server accepted the move', async () => {
    const onMoved = vi.fn()
    const { result } = renderHook(() => usePlannerPendingReschedule(t, context))

    await act(async () => {
      result.current.performReschedule('order-1', 'bay-1', '2026-08-21T11:00:00.000Z', 3_600_000, onMoved)
    })
    await waitFor(() => expect(onMoved).toHaveBeenCalledTimes(1))

    mutateAsync.mockRejectedValue(new Error('fail'))
    await act(async () => {
      result.current.performReschedule('order-2', 'bay-1', '2026-08-21T11:00:00.000Z', 3_600_000, onMoved)
    })
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(onMoved).toHaveBeenCalledTimes(1)
  })

  it('toasts the new slot and undo restores the previous bay, start and end', async () => {
    const { result } = renderHook(() => usePlannerPendingReschedule(t, context))

    await act(async () => {
      result.current.performReschedule('order-1', 'bay-1', '2026-08-21T11:00:00.000Z', 3_600_000)
    })

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    const [message, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [
      string,
      { action: { label: string; onClick: () => void } },
    ]
    expect(message).toBe('planner.page.rescheduled')
    expect(options.action.label).toBe('planner.page.undo')

    mutateAsync.mockClear()
    await act(async () => options.action.onClick())

    expect(mutateAsync).toHaveBeenCalledWith({
      id: 'order-1',
      bayId: 'bay-0',
      scheduledStartAt: '2026-08-20T08:00:00.000Z',
      scheduledEndAt: '2026-08-20T10:00:00.000Z',
    })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('planner.page.rescheduleUndone'))
  })

  it('toasts an error when the undo fails', async () => {
    const { result } = renderHook(() => usePlannerPendingReschedule(t, context))
    await act(async () => {
      result.current.performReschedule('order-1', 'bay-1', '2026-08-21T11:00:00.000Z', 3_600_000)
    })
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'planner.page.rescheduled',
        expect.objectContaining({ action: expect.objectContaining({ label: 'planner.page.undo' }) }),
      ),
    )
    const options = vi.mocked(toast.success).mock.calls[0]?.[1] as unknown as unknown as { action: { onClick: () => void } }

    mutateAsync.mockRejectedValue(new Error('fail'))
    await act(async () => options.action.onClick())

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('planner.page.rescheduleFailed'))
  })

  it('AUT-2065: names the blocking order and its window when the bay is occupied', async () => {
    mutateAsync.mockRejectedValue({
      status: 409,
      data: {
        code: 'WORKSHOP_BAY_OCCUPIED',
        orderNumber: 'WO-2026-0001',
        startAt: '2026-12-07T07:00:00.000Z',
        endAt: '2026-12-07T09:00:00.000Z',
      },
    })
    const tOccupied = ((key: string, options?: Record<string, string>) =>
      key === 'planner.page.bayOccupied' ? `${options?.orderNumber} ${options?.range}` : key) as never
    const { result } = renderHook(() => usePlannerPendingReschedule(tOccupied, context))

    await act(async () => {
      result.current.performReschedule('order-1', 'bay-1', '2026-12-07T07:00:00.000Z', 3_600_000)
    })

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('WO-2026-0001 08:00–10:00'))
  })

  it('AUT-4120: hands the toast to the caller, which shows it with a longer undo window', async () => {
    const onMoved = vi.fn()
    const { result } = renderHook(() => usePlannerPendingReschedule(t, context))

    await act(async () => {
      await result.current.performReschedule('order-1', 'bay-1', '2026-08-21T11:00:00.000Z', 3_600_000, onMoved)
    })
    expect(toast.success).not.toHaveBeenCalled()

    const move = onMoved.mock.calls[0]?.[0] as PlannerMove
    expect(move.previousLabel).toMatch(/20\. Aug\. 2026 10:00–12:00/)
    expect(move.nextLabel).toMatch(/Bay 1, .*21\. Aug\. 2026 13:00–14:00/)
    act(() => move.announce())
    act(() => move.announce())
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith(
      'planner.page.rescheduled',
      expect.objectContaining({ duration: PLANNER_MOVE_UNDO_MS }),
    )
  })

  it('AUT-4120: after an undo the move toast is dismissed and not shown again', async () => {
    const onMoved = vi.fn()
    vi.mocked(toast.success).mockReturnValue('toast-1')
    const { result } = renderHook(() => usePlannerPendingReschedule(t, context))
    await act(async () => {
      await result.current.performReschedule('order-1', 'bay-1', '2026-08-21T11:00:00.000Z', 3_600_000, onMoved)
    })
    const move = onMoved.mock.calls[0]?.[0] as PlannerMove
    act(() => move.announce())

    await act(async () => expect(await move.undo()).toBeNull())

    expect(toast.dismiss).toHaveBeenCalledWith('toast-1')
    vi.mocked(toast.success).mockClear()
    act(() => move.announce())
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('AUT-4120: a failed undo returns the message and keeps the toast available', async () => {
    const onMoved = vi.fn()
    const { result } = renderHook(() => usePlannerPendingReschedule(t, context))
    await act(async () => {
      await result.current.performReschedule('order-1', 'bay-1', '2026-08-21T11:00:00.000Z', 3_600_000, onMoved)
    })
    const move = onMoved.mock.calls[0]?.[0] as PlannerMove
    mutateAsync.mockRejectedValue(new Error('fail'))

    await act(async () => expect(await move.undo()).toBe('planner.page.rescheduleFailed'))

    act(() => move.announce())
    expect(toast.success).toHaveBeenCalledWith('planner.page.rescheduled', expect.anything())
  })
})
