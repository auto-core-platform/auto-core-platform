// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import * as workshopApi from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { useWorkshopOrderActions } from './useWorkshopOrderActions'
import { removeOrderFieldConflict } from '../order-field-conflict-store'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/lib/toast-actions', () => ({ toastSuccessWithUndo: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }))
vi.mock('@/api/workshop', () => ({
  useUpdateWorkshopTask: vi.fn(),
  useUpdateWorkshopOrderNotes: () => ({ mutateAsync: vi.fn() }),
  fetchLatestWorkshopOrder: vi.fn(),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/features/interaction/use-run-workshop-order-notes-undo', () => ({ useRunWorkshopOrderNotesUndo: () => vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const withNotes = (mechanicNotes: string) =>
  ({ id: 'order-1', status: 'INTAKE', tasks: [{ id: 'task-1', mechanicNotes }] }) as unknown as WorkshopOrder
const order = withNotes('Start')
const stale = Object.assign(new Error('stale'), { status: 409, data: { code: 'WORKSHOP_TASK_NOTES_STALE' } })
const sent = (mechanicNotes: string, expectedMechanicNotes: string) => ({
  orderId: 'order-1',
  taskId: 'task-1',
  mechanicNotes,
  expectedMechanicNotes,
})

describe('task mechanic notes changed elsewhere (AUT-4382)', () => {
  const mutateAsync = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    removeOrderFieldConflict(order.id, { field: 'mechanicNotes', taskId: 'task-1' })
    mutateAsync.mockReset().mockRejectedValueOnce(stale).mockResolvedValue({})
    vi.mocked(workshopApi.useUpdateWorkshopTask).mockReturnValue({
      mutateAsync,
    } as unknown as ReturnType<typeof workshopApi.useUpdateWorkshopTask>)
    vi.mocked(workshopApi.fetchLatestWorkshopOrder).mockResolvedValue(withNotes('Office text'))
  })

  async function refused(shown = order) {
    const hook = renderHook(() => useWorkshopOrderActions(shown, false))
    await act(async () => {
      await hook.result.current.saveTaskNotes('task-1', 'Start and mine', 'Start')
    })
    return hook
  }

  it('sends the notes the edit started from, not the newer ones on the page', async () => {
    await refused(withNotes('Office text'))

    expect(mutateAsync).toHaveBeenCalledWith(sent('Start and mine', 'Start'))
  })

  it('keeps both versions of the task notes', async () => {
    const { result } = await refused()

    expect(result.current.conflicts).toEqual([
      { field: 'mechanicNotes', taskId: 'task-1', base: 'Start', mine: 'Start and mine', theirs: 'Office text' },
    ])
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('saves the chosen text on top of the newer notes', async () => {
    const { result } = await refused()

    await act(async () => result.current.resolveConflict(result.current.conflicts[0]!, 'both'))

    expect(mutateAsync).toHaveBeenLastCalledWith(sent('both', 'Office text'))
    expect(result.current.conflicts).toEqual([])
  })

  it('brings the choice back when saving it fails', async () => {
    const { result } = await refused()
    mutateAsync.mockReset().mockRejectedValue(new Error('offline'))

    await act(async () => result.current.resolveConflict(result.current.conflicts[0]!, 'both'))

    expect(toast.error).toHaveBeenCalled()
    expect(result.current.conflicts).toEqual([expect.objectContaining({ mine: 'both', theirs: 'Office text' })])
  })

  it('rejects when the newer notes cannot be loaded, so the editor keeps the text', async () => {
    vi.mocked(workshopApi.fetchLatestWorkshopOrder).mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() => useWorkshopOrderActions(order, false))

    await act(async () => {
      await expect(result.current.saveTaskNotes('task-1', 'Start and mine', 'Start')).rejects.toThrow('stale')
    })

    expect(toast.error).toHaveBeenCalled()
  })
})
