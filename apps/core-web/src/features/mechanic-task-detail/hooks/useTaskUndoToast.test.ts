import { createElement, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as mechanicApi from '@/api/mechanic'
import { deWorkshop } from '@/test/de-workshop'
import deErrors from '../../../../../../locales/de/errors.json'
import { useTaskUndoToast } from './useTaskUndoToast'

vi.mock('@/api/mechanic', async (importOriginal) => ({
  ...(await importOriginal<typeof mechanicApi>()),
  undoMechanicTaskAction: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const lifecycle = deWorkshop.mechanic.taskDetail.lifecycle
const queryClient = new QueryClient()
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(QueryClientProvider, { client: queryClient }, children)

type UndoOptions = { duration: number; action: { label: string; onClick: () => void }; actionButtonStyle: { minHeight: number } }

function showToast(action: 'START' | 'COMPLETE', onUndone = vi.fn()) {
  const { result } = renderHook(() => useTaskUndoToast(), { wrapper })
  act(() => result.current('Gestartet', 'task-1', action, onUndone))
  const [, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, UndoOptions]
  return { options, onUndone }
}

describe('useTaskUndoToast', () => {
  beforeEach(() => vi.clearAllMocks())

  it('offers "Rückgängig" for 10 seconds with a target of at least 44px', () => {
    const { options } = showToast('START')

    expect(options.duration).toBe(10_000)
    expect(options.action.label).toBe(lifecycle.undo)
    expect(options.actionButtonStyle.minHeight).toBeGreaterThanOrEqual(44)
  })

  it('takes the action back, says so and reloads the mechanic data', async () => {
    vi.mocked(mechanicApi.undoMechanicTaskAction).mockResolvedValue(undefined)
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const { options, onUndone } = showToast('COMPLETE')

    act(() => options.action.onClick())

    await waitFor(() => expect(onUndone).toHaveBeenCalled())
    expect(mechanicApi.undoMechanicTaskAction).toHaveBeenCalledWith('task-1', 'COMPLETE')
    expect(toast.success).toHaveBeenLastCalledWith(lifecycle.toast.undone)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: mechanicApi.mechanicQueueKeys.all })
  })

  it.each(['MECHANIC_UNDO_LOCKED', 'MECHANIC_UNDO_EXPIRED', 'MECHANIC_ATTENDANCE_REQUIRED'] as const)(
    'shows the reason when the server refuses with %s and keeps the state',
    async (code) => {
      vi.mocked(mechanicApi.undoMechanicTaskAction).mockRejectedValue(
        Object.assign(new Error('refused'), { response: { status: 409, data: { code } } }),
      )
      const { options, onUndone } = showToast('START')

      act(() => options.action.onClick())

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deErrors.codes[code]))
      expect(onUndone).not.toHaveBeenCalled()
    },
  )
})
