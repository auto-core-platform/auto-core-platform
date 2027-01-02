import { createElement, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as mechanicApi from '@/api/mechanic'
import { deWorkshop } from '@/test/de-workshop'
import errorsDe from '../../../../../../locales/de/errors.json' with { type: 'json' }
import { useTaskLifecycle } from './useTaskLifecycle'

const lifecycleToast = deWorkshop.mechanic.taskDetail.lifecycle.toast
const http409 = 'Die Anfrage steht im Konflikt mit dem aktuellen Stand.'

const mockNavigate = vi.fn()
vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}))

vi.mock('@/api/mechanic')
vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
  },
}))

const withUndo = expect.objectContaining({ duration: 10_000, action: expect.objectContaining({ label: 'Rückgängig' }) })
const TASK_ID = 'test-task-123'

const queryClient = new QueryClient()
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(QueryClientProvider, { client: queryClient }, children)
const attendanceRequired = Object.assign(new Error('x'), {
  response: { status: 409, data: { code: 'MECHANIC_ATTENDANCE_REQUIRED' } },
})

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

describe('useTaskLifecycle', () => {
  const mockStartMutateAsync = vi.fn()
  const mockSwitchMutateAsync = vi.fn()
  const mockPauseMutateAsync = vi.fn()
  const mockCompleteMutateAsync = vi.fn()
  const mockRefetch = vi.fn()
  const mockFlushPendingNotes = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()

    asMock(mechanicApi.useStartTask).mockReturnValue({
      mutateAsync: mockStartMutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof mechanicApi.useStartTask>)

    asMock(mechanicApi.useSwitchTask).mockReturnValue({
      mutateAsync: mockSwitchMutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof mechanicApi.useSwitchTask>)

    asMock(mechanicApi.usePauseTask).mockReturnValue({
      mutateAsync: mockPauseMutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof mechanicApi.usePauseTask>)

    asMock(mechanicApi.useCompleteTask).mockReturnValue({
      mutateAsync: mockCompleteMutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof mechanicApi.useCompleteTask>)

    mockRefetch.mockResolvedValue({})
    mockFlushPendingNotes.mockResolvedValue(true)
  })

  const runningTask = {
    taskId: 'task-running',
    taskTitle: 'Bremsbeläge vorne erneuern',
    orderNumber: 'WO-2026-0003',
    plate: 'W-7741UA',
    startedAt: '2026-03-01T08:12:00.000Z',
  }

  const setupHook = (running?: typeof runningTask) =>
    renderHook(
      () =>
        useTaskLifecycle({
          taskId: TASK_ID,
          refetch: mockRefetch,
          runningTask: running,
          flushPendingNotes: mockFlushPendingNotes,
        }),
      { wrapper },
    )

  it('initializes with closed dialogs and no preselected switch reason (AUT-2612)', () => {
    const { result } = setupHook()

    expect(result.current.pauseDialogOpen).toBe(false)
    expect(result.current.switchDialogOpen).toBe(false)
    expect(result.current.selectedSwitchReason).toBeNull()
    expect(result.current.switchRetrying).toBe(false)
  })

  describe('handleStart', () => {
    it('opens the switch dialog instead of starting while another task runs', async () => {
      const { result } = setupHook(runningTask)

      await act(async () => {
        await result.current.handleStart()
      })

      expect(mockStartMutateAsync).not.toHaveBeenCalled()
      expect(result.current.switchDialogOpen).toBe(true)
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('names the running task and opens the switch dialog on LABOR_ENTRY_ALREADY_OPEN', async () => {
      mockStartMutateAsync.mockRejectedValue({
        response: { status: 409, data: { code: 'LABOR_ENTRY_ALREADY_OPEN', runningTaskId: 'other' } },
        message: 'Conflict',
      })
      const { result } = setupHook()

      await act(async () => {
        await result.current.handleStart()
      })

      expect(mockRefetch).toHaveBeenCalledOnce()
      expect(result.current.switchDialogOpen).toBe(true)
      expect(toast.info).toHaveBeenCalledWith('Sie arbeiten bereits an einer Aufgabe.')
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('does not open the switch dialog for a 409 start without that code', async () => {
      mockStartMutateAsync.mockRejectedValue({ response: { status: 409 }, message: 'Conflict' })
      const { result } = setupHook()

      await act(async () => {
        await result.current.handleStart()
      })

      expect(result.current.switchDialogOpen).toBe(false)
      expect(toast.error).toHaveBeenCalledWith(http409)
    })

    it('shows the German text of LABOR_ENTRY_NOT_FOUND when pausing without a running entry', async () => {
      mockPauseMutateAsync.mockRejectedValueOnce({
        response: { status: 409, data: { code: 'LABOR_ENTRY_NOT_FOUND' } },
        message: 'Conflict',
      })
      const { result } = setupHook()

      await act(async () => {
        await result.current.handlePauseConfirm('WAITING_PARTS')
      })

      expect(toast.error).toHaveBeenCalledWith('Keine laufende Stempelung für diese Aufgabe.')
    })

    it('successfully starts the task and displays success toast', async () => {
      mockStartMutateAsync.mockResolvedValueOnce({})
      const { result } = setupHook()

      await act(async () => {
        await result.current.handleStart()
      })

      expect(mockStartMutateAsync).toHaveBeenCalledWith({ taskId: TASK_ID })
      expect(toast.success).toHaveBeenCalledWith(lifecycleToast.taskStarted, withUndo)
    })

    it('displays error toast when start fails', async () => {
      mockStartMutateAsync.mockRejectedValueOnce(new Error('Network error'))
      const { result } = setupHook()

      await act(async () => {
        await result.current.handleStart()
      })

      expect(toast.error).toHaveBeenCalledWith(lifecycleToast.taskStartFailed)
    })

    it('opens the clock-in sheet instead of an error toast when the mechanic is not clocked in (AUT-1492)', async () => {
      mockStartMutateAsync.mockRejectedValueOnce(attendanceRequired)
      const { result } = setupHook()

      await act(async () => {
        await result.current.handleStart()
      })

      expect(result.current.clockInStartOpen).toBe(true)
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('clocks in and starts with one request, closes the sheet and reloads attendance (AUT-1492)', async () => {
      mockStartMutateAsync.mockRejectedValueOnce(attendanceRequired).mockResolvedValueOnce({})
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
      const { result } = setupHook()

      await act(async () => {
        await result.current.handleStart()
      })
      await act(async () => {
        await result.current.handleClockInStart()
      })

      expect(mockStartMutateAsync).toHaveBeenLastCalledWith({ taskId: TASK_ID, clockIn: true })
      expect(toast.success).toHaveBeenCalledWith(lifecycleToast.taskStarted, withUndo)
      expect(result.current.clockInStartOpen).toBe(false)
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['hr'] })
    })

    it('shows the error toast when clock-in and start fails (AUT-1492)', async () => {
      mockStartMutateAsync.mockRejectedValueOnce(new Error('Network error'))
      const { result } = setupHook()

      await act(async () => {
        await result.current.handleClockInStart()
      })

      expect(toast.error).toHaveBeenCalledWith(lifecycleToast.taskStartFailed)
    })
  })

  describe('clock-in refused on a vacation day (AUT-3004)', () => {
    const onLeave = Object.assign(new Error('x'), {
      response: { status: 409, data: { code: 'ATTENDANCE_ON_LEAVE_DAY' } },
    })
    const conflict = Object.assign(new Error('x'), { response: { status: 409, data: {} } })

    const switchFromSheet = async () => {
      const hook = setupHook(runningTask)
      act(() => {
        hook.result.current.setSelectedSwitchReason('WAITING_PARTS')
      })
      await act(async () => {
        await hook.result.current.handleSwitchConfirm()
      })
      await act(async () => {
        await hook.result.current.handleClockInStart()
      })
      return hook
    }

    it('keeps the sheet open and reloads attendance so the reason shows', async () => {
      mockStartMutateAsync.mockRejectedValueOnce(attendanceRequired).mockRejectedValueOnce(onLeave)
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
      const { result } = setupHook()

      await act(async () => {
        await result.current.handleStart()
      })
      invalidate.mockClear()
      await act(async () => {
        await result.current.handleClockInStart()
      })

      expect(result.current.clockInStartOpen).toBe(true)
      expect(toast.error).toHaveBeenCalledTimes(1)
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['hr'] })
    })

    it('does not retry a refused switch as a plain start', async () => {
      mockSwitchMutateAsync.mockRejectedValueOnce(attendanceRequired).mockRejectedValueOnce(onLeave)

      await switchFromSheet()

      expect(mockStartMutateAsync).not.toHaveBeenCalled()
      expect(toast.error).not.toHaveBeenCalledWith(lifecycleToast.taskAlreadyInProgress)
      expect(toast.error).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['the switch', false],
      ['the retry as start', true],
    ])('shows that the order is closed when %s is refused for it', async (_name, viaRetry) => {
      const orderClosed = Object.assign(new Error('x'), {
        response: { status: 409, data: { code: 'MECHANIC_ORDER_CLOSED' } },
      })
      mockSwitchMutateAsync
        .mockRejectedValueOnce(attendanceRequired)
        .mockRejectedValueOnce(viaRetry ? conflict : orderClosed)
      if (viaRetry) mockStartMutateAsync.mockRejectedValueOnce(orderClosed)

      await switchFromSheet()

      expect(mockStartMutateAsync).toHaveBeenCalledTimes(viaRetry ? 1 : 0)
      expect(toast.error).toHaveBeenCalledTimes(1)
      expect(toast.error).toHaveBeenCalledWith(errorsDe.codes.MECHANIC_ORDER_CLOSED)
    })

    it('says that the repair order is missing instead of retrying the switch as a start (AUT-4909)', async () => {
      const required = Object.assign(new Error('x'), {
        response: { status: 409, data: { code: 'WORKSHOP_REPAIR_ORDER_REQUIRED' } },
      })
      mockSwitchMutateAsync.mockRejectedValueOnce(attendanceRequired).mockRejectedValueOnce(required)

      await switchFromSheet()

      expect(mockStartMutateAsync).not.toHaveBeenCalled()
      expect(toast.error).toHaveBeenCalledWith(errorsDe.codes.WORKSHOP_REPAIR_ORDER_REQUIRED)
    })

    it('does not report "already in progress" when the retry-as-start is refused', async () => {
      mockSwitchMutateAsync.mockRejectedValueOnce(attendanceRequired).mockRejectedValueOnce(conflict)
      mockStartMutateAsync.mockRejectedValueOnce(onLeave)

      await switchFromSheet()

      expect(toast.error).not.toHaveBeenCalledWith(lifecycleToast.taskAlreadyInProgress)
      expect(toast.error).toHaveBeenCalledTimes(1)
    })
  })

  describe('handlePauseConfirm', () => {
    it('cancels pending saves, pauses task, closes dialog, and displays toast', async () => {
      mockPauseMutateAsync.mockResolvedValueOnce({})
      const { result } = setupHook()

      act(() => {
        result.current.setPauseDialogOpen(true)
      })

      await act(async () => {
        await result.current.handlePauseConfirm('OTHER', 'Bühne belegt')
      })

      expect(mockFlushPendingNotes).toHaveBeenCalledOnce()
      expect(mockPauseMutateAsync).toHaveBeenCalledWith({
        taskId: TASK_ID,
        payload: { pauseReason: 'OTHER', pauseNote: 'Bühne belegt' },
      })
      expect(toast.success).toHaveBeenCalledWith(lifecycleToast.taskPaused)
      expect(result.current.pauseDialogOpen).toBe(false)
    })

    it('displays error toast and closes dialog when pause fails', async () => {
      mockPauseMutateAsync.mockRejectedValueOnce(new Error('Pause failed'))
      const { result } = setupHook()

      act(() => {
        result.current.setPauseDialogOpen(true)
      })

      await act(async () => {
        await result.current.handlePauseConfirm('WAITING_PARTS')
      })

      expect(mockFlushPendingNotes).toHaveBeenCalledOnce()
      expect(toast.error).toHaveBeenCalledWith(lifecycleToast.taskPauseFailed)
      expect(result.current.pauseDialogOpen).toBe(false)
    })

    it('closes dialog when pause returns 409 conflict', async () => {
      const conflictError = Object.assign(new Error('No open labor entry found'), {
        status: 409,
      })
      mockPauseMutateAsync.mockRejectedValueOnce(conflictError)
      const { result } = setupHook()

      act(() => {
        result.current.setPauseDialogOpen(true)
      })

      await act(async () => {
        await result.current.handlePauseConfirm('WAITING_PARTS')
      })

      expect(toast.error).toHaveBeenCalledWith(http409)
      expect(result.current.pauseDialogOpen).toBe(false)
    })
  })

  describe('handleComplete', () => {
    it('cancels pending saves, completes task, stays on the task for the handoff, and shows toast', async () => {
      mockCompleteMutateAsync.mockResolvedValueOnce({})
      const { result } = setupHook()

      await act(async () => {
        await result.current.handleComplete()
      })

      expect(mockFlushPendingNotes).toHaveBeenCalledOnce()
      expect(mockCompleteMutateAsync).toHaveBeenCalledWith({ taskId: TASK_ID })
      expect(toast.success).toHaveBeenCalledWith(lifecycleToast.taskCompleted, withUndo)
      expect(mockNavigate).not.toHaveBeenCalled()
      expect(result.current.justCompleted).toBe(true)
    })

    it('AUT-3209: undoing the completion takes the handoff card away again', async () => {
      mockCompleteMutateAsync.mockResolvedValue({})
      asMock(mechanicApi.undoMechanicTaskAction).mockResolvedValue(undefined)
      const { result } = renderHook(
        () => useTaskLifecycle({ taskId: TASK_ID, refetch: mockRefetch, flushPendingNotes: mockFlushPendingNotes }),
        { wrapper },
      )
      await act(() => result.current.handleComplete())
      expect(result.current.justCompleted).toBe(true)

      const [, options] = asMock(toast.success).mock.calls[0] as [string, { action: { onClick: () => void } }]
      await act(async () => options.action.onClick())

      expect(mechanicApi.undoMechanicTaskAction).toHaveBeenCalledWith(TASK_ID, 'COMPLETE')
      expect(result.current.justCompleted).toBe(false)
    })

    it('closes the confirmation dialog on success and keeps it open on failure', async () => {
      mockCompleteMutateAsync.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({})
      const { result } = setupHook()

      act(() => result.current.setCompleteDialogOpen(true))
      await act(async () => {
        await result.current.handleComplete()
      })
      expect(result.current.completeDialogOpen).toBe(true)

      await act(async () => {
        await result.current.handleComplete()
      })
      expect(result.current.completeDialogOpen).toBe(false)
    })

    it('drops the unsynced notes draft only once the server confirmed the completion', async () => {
      const onCompleted = vi.fn()
      mockCompleteMutateAsync.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({})
      const { result } = renderHook(
        () =>
          useTaskLifecycle({
            taskId: TASK_ID,
            refetch: mockRefetch,
            flushPendingNotes: mockFlushPendingNotes,
            onCompleted,
          }),
        { wrapper },
      )

      await act(async () => {
        await result.current.handleComplete()
      })
      expect(onCompleted).not.toHaveBeenCalled()

      await act(async () => {
        await result.current.handleComplete()
      })
      expect(onCompleted).toHaveBeenCalledTimes(1)
    })

    it('displays error toast when completion fails', async () => {
      mockCompleteMutateAsync.mockRejectedValueOnce(new Error('Completion failed'))
      const { result } = setupHook()

      await act(async () => {
        await result.current.handleComplete()
      })

      expect(mockFlushPendingNotes).toHaveBeenCalledOnce()
      expect(toast.error).toHaveBeenCalledWith(lifecycleToast.taskCompleteFailed)
      expect(mockNavigate).not.toHaveBeenCalled()
    })

    it('shows the mechanic copy and closes the dialog when the estimate is not approved (AUT-2405)', async () => {
      mockCompleteMutateAsync.mockRejectedValueOnce({
        response: { status: 409, data: { code: 'WORKSHOP_ESTIMATE_NOT_APPROVED', message: 'Record the approval or continue with a reason.' } },
      })
      const { result } = setupHook()
      act(() => result.current.setCompleteDialogOpen(true))
      expect(result.current.completeDialogOpen).toBe(true)

      await act(async () => {
        await result.current.handleComplete()
      })

      expect(toast.error).toHaveBeenCalledWith(lifecycleToast.estimateNotApproved)
      expect(result.current.completeDialogOpen).toBe(false)
      expect(mockNavigate).not.toHaveBeenCalled()
    })

    it('reloads the task after a refused completion so open parts show up', async () => {
      mockCompleteMutateAsync.mockRejectedValueOnce(new Error('Completion failed'))
      mockRefetch.mockClear()
      const { result } = setupHook()

      await act(async () => {
        await result.current.handleComplete()
      })

      expect(mockRefetch).toHaveBeenCalledTimes(1)
    })

    it('closes the confirm dialog when the server refuses because parts are open', async () => {
      mockCompleteMutateAsync.mockRejectedValueOnce({
        response: { status: 409, data: { code: 'MECHANIC_TASK_PARTS_OPEN', parts: 'Oil Filter ×2' } },
      })
      const { result } = setupHook()

      await act(async () => {
        result.current.setCompleteDialogOpen(true)
      })
      expect(result.current.completeDialogOpen).toBe(true)

      await act(async () => {
        await result.current.handleComplete()
      })

      expect(result.current.completeDialogOpen).toBe(false)
    })
  })

  it('reports the notes as being saved until the flush is through, and only then sends the action (AUT-3187)', async () => {
    let finishFlush: (saved: boolean) => void = () => undefined
    mockFlushPendingNotes.mockReturnValue(new Promise<boolean>((resolve) => (finishFlush = resolve)))
    const { result } = renderHook(
      () => useTaskLifecycle({ taskId: TASK_ID, refetch: mockRefetch, flushPendingNotes: mockFlushPendingNotes }),
      { wrapper },
    )

    let completion: Promise<void> = Promise.resolve()
    act(() => {
      completion = result.current.handleComplete()
    })
    expect(result.current.savingNotes).toBe(true)
    expect(result.current.pending.complete).toBe(true)
    expect(mockCompleteMutateAsync).not.toHaveBeenCalled()

    await act(async () => {
      finishFlush(true)
      await completion
    })
    expect(result.current.savingNotes).toBe(false)
    expect(mockCompleteMutateAsync).toHaveBeenCalledOnce()
  })

  describe('handleSwitchConfirm', () => {
    it('cancels pending save, switches task, closes dialog, and shows toast', async () => {
      mockSwitchMutateAsync.mockResolvedValueOnce({})
      const { result } = setupHook()

      act(() => {
        result.current.setSwitchDialogOpen(true)
        result.current.setSelectedSwitchReason('WAITING_PARTS')
      })

      await act(async () => {
        await result.current.handleSwitchConfirm()
      })

      expect(mockFlushPendingNotes).toHaveBeenCalledOnce()
      expect(mockSwitchMutateAsync).toHaveBeenCalledWith({
        taskId: TASK_ID,
        payload: { previousPauseReason: 'WAITING_PARTS' },
      })
      expect(toast.success).toHaveBeenCalledWith(lifecycleToast.taskSwitched, withUndo)
      expect(result.current.switchDialogOpen).toBe(false)
    })

    it('opens the clock-in sheet instead of the retry-as-start toast when the switch is refused for attendance (AUT-1492)', async () => {
      mockSwitchMutateAsync.mockRejectedValueOnce(attendanceRequired)
      const { result } = setupHook(runningTask)
      act(() => {
        result.current.setSelectedSwitchReason('WAITING_PARTS')
      })

      act(() => {
        result.current.setSwitchDialogOpen(true)
      })
      await act(async () => {
        await result.current.handleSwitchConfirm()
      })

      expect(result.current.clockInStartOpen).toBe(true)
      expect(result.current.switchDialogOpen).toBe(false)
      expect(mockStartMutateAsync).not.toHaveBeenCalled()
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('re-sends the switch with clockIn from the sheet and reloads attendance (AUT-1492)', async () => {
      mockSwitchMutateAsync.mockRejectedValueOnce(attendanceRequired).mockResolvedValueOnce({})
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
      const { result } = setupHook(runningTask)

      act(() => {
        result.current.setSelectedSwitchReason('WAITING_PARTS')
      })
      await act(async () => {
        await result.current.handleSwitchConfirm()
      })
      await act(async () => {
        await result.current.handleClockInStart()
      })

      expect(mockSwitchMutateAsync).toHaveBeenLastCalledWith({
        taskId: TASK_ID,
        payload: { previousPauseReason: 'WAITING_PARTS', clockIn: true },
      })
      expect(toast.success).toHaveBeenCalledWith(lifecycleToast.taskSwitched, withUndo)
      expect(result.current.clockInStartOpen).toBe(false)
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['hr'] })
    })

    it('opens the clock-in sheet when the retry-as-start is refused for attendance (AUT-1492)', async () => {
      mockSwitchMutateAsync.mockRejectedValueOnce(
        Object.assign(new Error('x'), { response: { status: 409, data: {} } }),
      )
      mockStartMutateAsync.mockRejectedValueOnce(attendanceRequired)
      const { result } = setupHook()
      act(() => {
        result.current.setSelectedSwitchReason('WAITING_PARTS')
      })

      await act(async () => {
        await result.current.handleSwitchConfirm()
      })

      expect(result.current.clockInStartOpen).toBe(true)
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('keeps the clock-in sheet open when clock-in and start fails (AUT-1492)', async () => {
      mockStartMutateAsync.mockRejectedValueOnce(attendanceRequired).mockRejectedValueOnce(new Error('Network error'))
      const { result } = setupHook()

      await act(async () => {
        await result.current.handleStart()
      })
      await act(async () => {
        await result.current.handleClockInStart()
      })

      expect(result.current.clockInStartOpen).toBe(true)
      expect(toast.error).toHaveBeenCalledWith(lifecycleToast.taskStartFailed)
    })

    it('displays error toast when switch fails with non-409 error', async () => {
      mockSwitchMutateAsync.mockRejectedValueOnce(new Error('Server unavailable'))
      const { result } = setupHook()
      act(() => {
        result.current.setSelectedSwitchReason('WAITING_PARTS')
      })

      await act(async () => {
        await result.current.handleSwitchConfirm()
      })

      expect(toast.error).toHaveBeenCalledWith(lifecycleToast.taskSwitchFailed)
      expect(mockStartMutateAsync).not.toHaveBeenCalled()
    })

    it('retries as start task upon 409 conflict and succeeds', async () => {
      const conflictError = { response: { status: 409 }, message: 'Conflict' }
      mockSwitchMutateAsync.mockRejectedValueOnce(conflictError)
      mockStartMutateAsync.mockResolvedValueOnce({})

      const { result } = setupHook()
      act(() => {
        result.current.setSelectedSwitchReason('WAITING_PARTS')
      })

      act(() => {
        result.current.setSwitchDialogOpen(true)
      })

      await act(async () => {
        await result.current.handleSwitchConfirm()
      })

      expect(mockRefetch).toHaveBeenCalled()
      expect(mockStartMutateAsync).toHaveBeenCalledWith({ taskId: TASK_ID })
      expect(toast.success).toHaveBeenCalledWith(lifecycleToast.taskStarted, withUndo)
      expect(result.current.switchDialogOpen).toBe(false)
      expect(result.current.switchRetrying).toBe(false)
    })

    it('shows specific error toast if retry start also encounters 409 conflict', async () => {
      const conflictError = { response: { status: 409 }, message: 'Conflict' }
      mockSwitchMutateAsync.mockRejectedValueOnce(conflictError)
      mockStartMutateAsync.mockRejectedValueOnce(conflictError)

      const { result } = setupHook()
      act(() => {
        result.current.setSelectedSwitchReason('WAITING_PARTS')
      })

      await act(async () => {
        await result.current.handleSwitchConfirm()
      })

      expect(mockRefetch).toHaveBeenCalled()
      expect(mockStartMutateAsync).toHaveBeenCalledWith({ taskId: TASK_ID })
      expect(toast.error).toHaveBeenCalledWith(lifecycleToast.taskAlreadyInProgress)
      expect(result.current.switchRetrying).toBe(false)
    })

    it('shows generic error toast if retry start encounters non-409 error', async () => {
      const conflictError = { response: { status: 409 }, message: 'Conflict' }
      mockSwitchMutateAsync.mockRejectedValueOnce(conflictError)
      mockStartMutateAsync.mockRejectedValueOnce(new Error('Start failed after retry'))

      const { result } = setupHook()
      act(() => {
        result.current.setSelectedSwitchReason('WAITING_PARTS')
      })

      await act(async () => {
        await result.current.handleSwitchConfirm()
      })

      expect(mockRefetch).toHaveBeenCalled()
      expect(mockStartMutateAsync).toHaveBeenCalledWith({ taskId: TASK_ID })
      expect(toast.error).toHaveBeenCalledWith(lifecycleToast.taskStartFailed)
      expect(result.current.switchRetrying).toBe(false)
    })
  })

  describe('open diagnosis note (AUT-3187)', () => {
    const notesFailed = deWorkshop.mechanic.taskDetail.saveState.failed

    const actions = [
      {
        name: 'complete',
        mutate: mockCompleteMutateAsync,
        open: (api: ReturnType<typeof useTaskLifecycle>) => api.setCompleteDialogOpen(true),
        run: (api: ReturnType<typeof useTaskLifecycle>) => api.handleComplete(),
        isOpen: (api: ReturnType<typeof useTaskLifecycle>) => api.completeDialogOpen,
      },
      {
        name: 'pause',
        mutate: mockPauseMutateAsync,
        open: (api: ReturnType<typeof useTaskLifecycle>) => api.setPauseDialogOpen(true),
        run: (api: ReturnType<typeof useTaskLifecycle>) => api.handlePauseConfirm('WAITING_PARTS'),
        isOpen: (api: ReturnType<typeof useTaskLifecycle>) => api.pauseDialogOpen,
      },
      {
        name: 'switch',
        mutate: mockSwitchMutateAsync,
        open: (api: ReturnType<typeof useTaskLifecycle>) => {
          api.setSwitchDialogOpen(true)
          api.setSelectedSwitchReason('SWITCHED_TO_HIGHER_PRIORITY')
        },
        run: (api: ReturnType<typeof useTaskLifecycle>) => api.handleSwitchConfirm(),
        isOpen: (api: ReturnType<typeof useTaskLifecycle>) => api.switchDialogOpen,
      },
    ]

    it.each(actions)('$name runs only after the note is saved', async ({ mutate, open, run }) => {
      let finishSave: (saved: boolean) => void = () => undefined
      mockFlushPendingNotes.mockImplementation(() => new Promise<boolean>((resolve) => (finishSave = resolve)))
      mutate.mockResolvedValue({})
      const { result } = setupHook()
      act(() => open(result.current))

      let done: Promise<void> = Promise.resolve()
      act(() => {
        done = run(result.current)
      })

      expect(result.current.pending).toEqual({ start: true, switch: true, pause: true, complete: true })
      expect(mutate).not.toHaveBeenCalled()

      await act(async () => {
        finishSave(true)
        await done
      })

      expect(mutate).toHaveBeenCalledOnce()
      expect(result.current.pending).toEqual({ start: false, switch: false, pause: false, complete: false })
    })

    it.each(actions)('$name does not run when the note cannot be saved', async ({ mutate, open, run, isOpen }) => {
      mockFlushPendingNotes.mockResolvedValue(false)
      const { result } = setupHook()
      act(() => open(result.current))

      await act(async () => {
        await run(result.current)
      })

      expect(mutate).not.toHaveBeenCalled()
      expect(isOpen(result.current)).toBe(false)
      expect(result.current.justCompleted).toBe(false)
      expect(toast.error).toHaveBeenCalledWith(notesFailed)
      expect(toast.success).not.toHaveBeenCalled()
    })

    it.each(actions)('$name offline says that there is no network (AUT-3198)', async ({ mutate, open, run }) => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      mockFlushPendingNotes.mockResolvedValue(false)
      const { result } = setupHook()
      act(() => open(result.current))

      await act(async () => {
        await run(result.current)
      })

      expect(mutate).not.toHaveBeenCalled()
      expect(toast.error).toHaveBeenCalledWith('Kein Netz. Nicht gespeichert, bitte erneut versuchen.')
      vi.restoreAllMocks()
    })
  })
})
