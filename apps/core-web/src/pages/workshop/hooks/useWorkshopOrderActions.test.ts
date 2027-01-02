// @vitest-environment jsdom
import { renderHook, act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'

import * as workshopApi from '@/api/workshop'
import { toast } from 'sonner'
import { toastSuccessWithUndo } from '@/lib/toast-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getUndoEligibleEntry } from '@/features/interaction/undo-eligible-entry-store'
import { createWorkshopOrderUndoNotesAction } from '@/features/actions/work-order-undo-notes-action'
import { useRunWorkshopOrderNotesUndo } from '@/features/interaction/use-run-workshop-order-notes-undo'
import { useWorkshopOrderActions } from './useWorkshopOrderActions'

vi.mock('@/lib/toast-actions', () => ({
  toastSuccessWithUndo: vi.fn(),
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}))

vi.mock('@/api/workshop', () => ({
  useUpdateWorkshopTask: () => ({ mutateAsync: vi.fn() }),
 
  useUpdateWorkshopOrderNotes: vi.fn(),
  useUndoWorkshopOrderNotes: vi.fn(),
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

vi.mock('@/features/interaction/use-run-workshop-order-notes-undo', () => ({
  useRunWorkshopOrderNotesUndo: vi.fn(),
}))

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

const order = {
  id: 'order-1',
  notes: 'Before',
  status: 'INTAKE',
} as import('@/api/types').WorkshopOrder

describe('useWorkshopOrderActions notes undo pilot', () => {
  const runNotesUndo = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useRunWorkshopOrderNotesUndo).mockReturnValue(runNotesUndo)
    vi.mocked(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({
        ...order,
        notes: 'After',
        updatedAt: '2026-11-05T12:00:00.000Z',
      }),
    } as unknown as ReturnType<typeof workshopApi.useUpdateWorkshopOrderNotes>)
  })

  it('registers undo after server-confirmed notes save and exposes Cmd+K registry action', async () => {
    const { result } = renderHook(() => useWorkshopOrderActions(order, false))

    await act(async () => {
      await result.current.saveNotes('After')
    })

    expect(toastSuccessWithUndo).toHaveBeenCalledWith(
      'orderDetail.toast.notesSaved',
      'orderDetail.undoNotes.action',
      expect.any(Function),
    )
    const onUndo = vi.mocked(toastSuccessWithUndo).mock.calls[0][2]
    onUndo()
    expect(runNotesUndo).toHaveBeenCalledWith('order-1')

    const entry = getUndoEligibleEntry()
    expect(entry).toMatchObject({
      actionId: ENTITY_ACTION_IDS.workOrderUndoNotes,
      orderId: 'order-1',
      previousNotes: 'Before',
      expectedUpdatedAt: '2026-11-05T12:00:00.000Z',
    })

    const undoAction = createWorkshopOrderUndoNotesAction(((key: string) => key) as never)
    expect(
      undoAction.isEnabled({ ...order, updatedAt: '2026-11-05T12:00:00.000Z' }),
    ).toBe(true)
  })
})

// AUT-882: notes and reported issue are optimistic edits (ADR-0036 R1); the editor must not wait for the server.
describe('useWorkshopOrderActions optimistic notes and reported issue', () => {
  let mutateAsync: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useRunWorkshopOrderNotesUndo).mockReturnValue(vi.fn())
    mutateAsync = vi.fn()
    vi.mocked(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue({
      mutateAsync,
    } as unknown as ReturnType<typeof workshopApi.useUpdateWorkshopOrderNotes>)
  })

  it('returns before the server answers and offers Undo only after the save is confirmed', async () => {
    let confirm!: (value: unknown) => void
    mutateAsync.mockReturnValue(new Promise((resolve) => (confirm = resolve)))
    const { result } = renderHook(() => useWorkshopOrderActions(order, false))

    await act(async () => {
      await result.current.saveNotes('After')
    })
    expect(mutateAsync).toHaveBeenCalledWith({ id: 'order-1', notes: 'After', expectedNotes: 'Before' })
    expect(toastSuccessWithUndo).not.toHaveBeenCalled()

    await act(async () => confirm({ ...order, notes: 'After', updatedAt: '2026-11-05T12:00:00.000Z' }))
    expect(toastSuccessWithUndo).toHaveBeenCalledTimes(1)
  })

  it('offers to take back a changed note for the workshop too (AUT-4962)', async () => {
    mutateAsync.mockResolvedValue(order)
    const { result } = renderHook(() => useWorkshopOrderActions({ ...order, workshopNote: 'Old', workshop_note: 'Old' } as typeof order, false))
    await act(async () => {
      await result.current.saveWorkshopNote('New')
    })
    expect(toastSuccessWithUndo).toHaveBeenCalledTimes(1)
    await act(async () => vi.mocked(toastSuccessWithUndo).mock.calls[0]![2]())
    expect(mutateAsync).toHaveBeenLastCalledWith(expect.objectContaining({ workshopNote: 'Old' }))
  })

  it.each([
    { field: 'notes' as const, save: (r: ReturnType<typeof useWorkshopOrderActions>) => r.saveNotes('After'), failed: 'orderDetail.toast.notesSaveFailed', known: 'Before' },
    {
      field: 'reportedIssue' as const,
      save: (r: ReturnType<typeof useWorkshopOrderActions>) => r.saveReportedIssue('After'),
      failed: 'orderDetail.toast.reportedIssueSaveFailed',
      known: '',
    },
  ])('keeps a failure marker with Retry after the $field save is rejected', async ({ field, save, failed, known }) => {
    mutateAsync.mockRejectedValueOnce(new Error('rejected')).mockResolvedValue({ ...order, updatedAt: '2026-11-05T12:00:00.000Z' })
    const { result } = renderHook(() => useWorkshopOrderActions(order, false))

    await act(async () => {
      await save(result.current)
    })
    expect(toast.error).toHaveBeenCalledWith(failed)
    expect(result.current.failures).toEqual([{ field, value: { text: 'After', known } }])

    await act(async () => result.current.retry(result.current.failures[0]!))
    expect(mutateAsync).toHaveBeenCalledTimes(2)
    expect(result.current.failures).toEqual([])
  })

  it('AUT-4035: keeps the own text of a failed save for the return to the page and saves it again from the same start', async () => {
    let fail!: (reason: unknown) => void
    mutateAsync.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject))).mockResolvedValue(order)
    const left = { ...order, id: 'order-left' }
    const page = renderHook(() => useWorkshopOrderActions(left, false))
    await act(async () => {
      await page.result.current.saveNotes('After')
    })
    page.unmount()
    await act(async () => fail(new Error('offline')))

    const other = renderHook(() => useWorkshopOrderActions({ ...order, id: 'order-other' }, false))
    expect(other.result.current.failures).toEqual([])
    const back = renderHook(() => useWorkshopOrderActions(left, false))
    expect(back.result.current.failures).toEqual([{ field: 'notes', value: { text: 'After', known: 'Before' } }])

    await act(async () => back.result.current.retry(back.result.current.failures[0]!))
    expect(mutateAsync).toHaveBeenLastCalledWith({ id: 'order-left', notes: 'After', expectedNotes: 'Before' })
    expect(back.result.current.failures).toEqual([])
  })
})
