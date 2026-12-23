// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import * as workshopApi from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { useWorkshopOrderActions } from './useWorkshopOrderActions'

vi.mock('@/lib/toast-actions', () => ({ toastSuccessWithUndo: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }))
vi.mock('@/api/workshop', () => ({ useUpdateWorkshopOrderNotes: vi.fn(), fetchLatestWorkshopOrder: vi.fn() }))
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

    await act(async () => result.current.resolveConflict(result.current.conflicts[0]!, null))

    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(result.current.conflicts).toEqual([])
  })

  it('keeps the own text behind Retry when the new version cannot be loaded', async () => {
    vi.mocked(workshopApi.fetchLatestWorkshopOrder).mockRejectedValue(new Error('offline'))
    const { result } = await refusedSave()

    expect(result.current.failures).toEqual([{ field: 'reportedIssue', value: 'Bremsen Auspuff' }])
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
})
