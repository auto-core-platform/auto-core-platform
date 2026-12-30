// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import * as workshopApi from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { useWorkshopOrderActions } from './useWorkshopOrderActions'
import { removeOrderFieldConflict } from '../order-field-conflict-store'

const navigate = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }))

vi.mock('@/lib/toast-actions', () => ({ toastSuccessWithUndo: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }))
vi.mock('@/api/workshop', () => ({
  useUpdateWorkshopTask: () => ({ mutateAsync: vi.fn() }),
  useUpdateWorkshopOrderNotes: vi.fn(), fetchLatestWorkshopOrder: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/features/interaction/use-run-workshop-order-notes-undo', () => ({ useRunWorkshopOrderNotesUndo: () => vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const order = { id: 'order-1', reportedIssue: 'Bremsen', status: 'INTAKE' } as WorkshopOrder
const stale = Object.assign(new Error('stale'), { status: 409, data: { code: 'WORKSHOP_ORDER_FIELD_STALE' } })
const stored = (patch: Partial<WorkshopOrder>) => ({ ...order, ...patch }) as WorkshopOrder

describe('useWorkshopOrderActions concurrent change (AUT-4018)', () => {
  const mutateAsync = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    for (const field of ['notes', 'reportedIssue', 'priority'] as const) removeOrderFieldConflict(order.id, { field })
    mutateAsync.mockReset().mockRejectedValueOnce(stale).mockResolvedValue(stored({}))
    vi.mocked(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue({
      mutateAsync,
    } as unknown as ReturnType<typeof workshopApi.useUpdateWorkshopOrderNotes>)
    vi.mocked(workshopApi.fetchLatestWorkshopOrder).mockResolvedValue(stored({ reportedIssue: 'Bremsen, nicht fahren!' }))
  })

  async function refusedSave() {
    const hook = renderHook(() => useWorkshopOrderActions(order, false))
    await act(async () => {
      await hook.result.current.saveReportedIssue('Bremsen Auspuff', 'Bremsen')
    })
    return hook
  }

  it('keeps both versions without a failure marker or success toast', async () => {
    const { result } = await refusedSave()

    expect(result.current.conflicts).toEqual([
      { field: 'reportedIssue', base: 'Bremsen', mine: 'Bremsen Auspuff', theirs: 'Bremsen, nicht fahren!' },
    ])
    expect(result.current.failures).toEqual([])
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('saves the chosen text on top of the version that was shown', async () => {
    const { result } = await refusedSave()

    await act(async () => result.current.resolveConflict(result.current.conflicts[0]!, 'beides'))

    expect(mutateAsync).toHaveBeenLastCalledWith({
      id: 'order-1',
      reportedIssue: 'beides',
      expectedReportedIssue: 'Bremsen, nicht fahren!',
    })
    expect(result.current.conflicts).toEqual([])
  })

  it('sends nothing when the colleague version is kept', async () => {
    const { result } = await refusedSave()

    await act(async () => result.current.resolveConflict(result.current.conflicts[0]!, undefined))

    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(result.current.conflicts).toEqual([])
  })

  it('keeps the own text behind Retry when the new version cannot be loaded', async () => {
    vi.mocked(workshopApi.fetchLatestWorkshopOrder).mockRejectedValue(new Error('offline'))
    const { result } = await refusedSave()

    expect(result.current.failures).toEqual([{ field: 'reportedIssue', value: { text: 'Bremsen Auspuff', known: 'Bremsen' } }])
    expect(result.current.conflicts).toEqual([])
  })

  it('does not send an untouched editor back over a text that changed meanwhile', async () => {
    const { result } = renderHook(() => useWorkshopOrderActions(stored({ reportedIssue: 'neu' }), false))

    await act(async () => {
      await result.current.saveReportedIssue('Bremsen', 'Bremsen')
    })

    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('offers a refused priority as a choice', async () => {
    vi.mocked(workshopApi.fetchLatestWorkshopOrder).mockResolvedValue(stored({ priority: 'URGENT' }))
    const { result } = renderHook(() => useWorkshopOrderActions(order, false))

    await act(async () => {
      await result.current.savePriority('HIGH')
    })

    expect(result.current.conflicts).toEqual([{ field: 'priority', base: null, mine: 'HIGH', theirs: 'URGENT' }])
    await act(async () => result.current.resolveConflict(result.current.conflicts[0]!, 'HIGH'))
    expect(mutateAsync).toHaveBeenLastCalledWith({ id: 'order-1', priority: 'HIGH', expectedPriority: 'URGENT' })
  })

  it('says so after the page was left before the 409 arrived, and keeps the own text for the return', async () => {
    let refuse!: (reason: unknown) => void
    mutateAsync.mockReset().mockReturnValue(new Promise((_resolve, reject) => (refuse = reject)))
    const page = renderHook(() => useWorkshopOrderActions(order, false))
    await act(async () => {
      await page.result.current.saveReportedIssue('Bremsen Auspuff', 'Bremsen')
    })
    page.unmount()

    await act(async () => refuse(stale))

    expect(toast.error).toHaveBeenCalledWith(
      'orderDetail.conflict.unsaved',
      expect.objectContaining({ duration: Infinity, action: expect.objectContaining({ label: 'orderDetail.conflict.open' }) }),
    )
    const options = vi.mocked(toast.error).mock.calls[0]![1] as unknown as { action: { onClick: () => void } }
    options.action.onClick()
    expect(navigate).toHaveBeenCalledWith('/workshop/orders/order-1')
    const back = renderHook(() => useWorkshopOrderActions(order, false))
    expect(back.result.current.conflicts).toEqual([expect.objectContaining({ mine: 'Bremsen Auspuff' })])
  })

  it('keeps the first starting value when a second edit of the field is refused too', async () => {
    mutateAsync.mockReset().mockRejectedValue(stale)
    const { result } = renderHook(() => useWorkshopOrderActions(order, false))

    await act(async () => {
      await result.current.saveReportedIssue('Bremsen Auspuff', 'Bremsen')
    })
    await act(async () => {
      await result.current.saveReportedIssue('Bremsen Auspuff Licht', 'Bremsen Auspuff')
    })

    expect(result.current.conflicts).toEqual([expect.objectContaining({ base: 'Bremsen', mine: 'Bremsen Auspuff Licht' })])
  })

  it('shows the priority failure message when the new version cannot be loaded', async () => {
    vi.mocked(workshopApi.fetchLatestWorkshopOrder).mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() => useWorkshopOrderActions(order, false))

    await act(async () => {
      await result.current.savePriority('HIGH')
    })

    expect(toast.error).toHaveBeenCalledWith('orderDetail.toast.prioritySaveFailed')
    expect(result.current.conflicts).toEqual([])
  })

  it('saves or clears a pickup time kept from a closed editor', async () => {
    const { result } = renderHook(() => useWorkshopOrderActions(order, false))
    const theirs = '2026-01-02T10:00:00.000Z'
    mutateAsync.mockReset().mockResolvedValue(stored({}))

    await act(async () =>
      result.current.resolveConflict({ field: 'pickupPromisedAt', base: null, mine: null, theirs }, null),
    )

    expect(mutateAsync).toHaveBeenCalledWith({ id: 'order-1', pickupPromisedAt: null, expectedPickupPromisedAt: theirs })
    expect(toast.success).toHaveBeenCalledWith('orderDetail.conflict.saved')
  })
})
