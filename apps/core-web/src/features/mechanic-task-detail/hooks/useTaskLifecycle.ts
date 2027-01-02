import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { type MechanicTaskDetail, useCompleteTask, usePauseTask, useStartTask, useSwitchTask } from '@/api/mechanic'
import { getErrorCode, getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { PauseReason, SwitchReason } from '../types'
import { type ShowUndoableSuccess, useTaskUndoToast } from './useTaskUndoToast'

export type UseTaskLifecycleOptions = {
  taskId: string
  refetch: () => Promise<unknown>
  /** Another task the mechanic is clocked in on: "Start" then opens the switch dialog. */
  runningTask?: MechanicTaskDetail['runningTask']
  /** Saves open notes; false means they are not on the server and the action must not run. */
  flushPendingNotes: () => Promise<boolean>
  /** Called once the server has confirmed the completion (the unsynced notes draft is of no use anymore). */
  onCompleted?: () => void
}

const ESTIMATE_NOT_APPROVED = 'WORKSHOP_ESTIMATE_NOT_APPROVED'
const EXTRA_WORK_UNCONFIRMED = 'WORKSHOP_ESTIMATE_EXTRA_WORK_UNCONFIRMED'
export const MECHANIC_ATTENDANCE_REQUIRED = 'MECHANIC_ATTENDANCE_REQUIRED'
const LABOR_ENTRY_ALREADY_OPEN = 'LABOR_ENTRY_ALREADY_OPEN'
const ATTENDANCE_ON_LEAVE_DAY = 'ATTENDANCE_ON_LEAVE_DAY'
/** A 409 with one of these is not "another task runs": no retry as start, the server reason shows (AUT-3004, AUT-3203). */
const START_REFUSALS: ReadonlySet<string> = new Set([
  ATTENDANCE_ON_LEAVE_DAY,
  'MECHANIC_ORDER_CLOSED',
  'WORKSHOP_REPAIR_ORDER_REQUIRED',
])
/** A retry cannot succeed with these: the completion dialog closes so the hint shows. */
const COMPLETE_DEAD_ENDS: ReadonlySet<string> = new Set([
  'MECHANIC_TASK_PARTS_OPEN',
  ESTIMATE_NOT_APPROVED,
  EXTRA_WORK_UNCONFIRMED,
  'TASK_ALREADY_COMPLETED',
])

export interface ExecuteTaskStartParams {
  taskId: string
  startTask: ReturnType<typeof useStartTask>
  /** Also book "Kommen" in the same request (AUT-1492). */
  clockIn?: boolean
  /** Runs instead of the error toast when the server refused because the mechanic is not clocked in. */
  onAttendanceRequired?: () => void
  /** Runs after a successful start, e.g. to reload the attendance state after a "Kommen". */
  onStarted?: () => void
  /** Reloads the task after a 409 so the running task shows up; the switch dialog opens afterwards. */
  refetch?: () => Promise<unknown>
  onOtherTaskRunning?: () => void
  showUndoable: ShowUndoableSuccess
}

export async function executeTaskStart({
  taskId,
  startTask,
  clockIn,
  onAttendanceRequired,
  onStarted,
  refetch,
  onOtherTaskRunning,
  showUndoable,
}: ExecuteTaskStartParams): Promise<void> {
  try {
    await startTask.mutateAsync({ taskId, clockIn })
    showUndoable(i18n.t('mechanic.taskDetail.lifecycle.toast.taskStarted', { ns: 'workshop' }), taskId, 'START')
    onStarted?.()
  } catch (error: unknown) {
    // Attendance is also a 409: check its code first so it is not read as "another task runs".
    if (onAttendanceRequired && getErrorCode(error) === MECHANIC_ATTENDANCE_REQUIRED) {
      onAttendanceRequired()
      return
    }
    if (getErrorStatus(error) === 409 && getErrorCode(error) === LABOR_ENTRY_ALREADY_OPEN && onOtherTaskRunning) {
      // The page did not know yet that another task runs: say so, reload, then ask how it continues there.
      toast.info(getErrorMessage(error, i18n.t('mechanic.taskDetail.lifecycle.toast.taskStartFailed', { ns: 'workshop' })))
      await refetch?.()
      onOtherTaskRunning()
      return
    }
    toast.error(
      getErrorMessage(
        error,
        i18n.t('mechanic.taskDetail.lifecycle.toast.taskStartFailed', { ns: 'workshop' }),
      ),
    )
  }
}

/** AUT-3187: an action that leaves the task waits for the notes; if they cannot be saved it does not run. */
async function saveNotesFirst(flushPendingNotes: () => Promise<boolean>, onBlocked?: () => void): Promise<boolean> {
  if (await flushPendingNotes()) return true
  // AUT-3198: offline the mechanic needs to hear that nothing was booked, not only that the note is open.
  toast.error(
    navigator.onLine
      ? i18n.t('mechanic.taskDetail.saveState.failed', { ns: 'workshop' })
      : i18n.t('errors:generic.offline'),
  )
  // Close the dialog so the retry next to the notes is reachable.
  onBlocked?.()
  return false
}

export interface ExecuteTaskPauseParams {
  taskId: string
  reason: PauseReason
  note?: string
  pauseTask: ReturnType<typeof usePauseTask>
  flushPendingNotes: () => Promise<boolean>
  onSuccess: () => void
}

export async function executeTaskPause({
  taskId,
  reason,
  note,
  pauseTask,
  flushPendingNotes,
  onSuccess,
}: ExecuteTaskPauseParams): Promise<void> {
  if (!(await saveNotesFirst(flushPendingNotes, onSuccess))) return
  try {
    await pauseTask.mutateAsync({
      taskId,
      payload: note ? { pauseReason: reason, pauseNote: note } : { pauseReason: reason },
    })
    toast.success(i18n.t('mechanic.taskDetail.lifecycle.toast.taskPaused', { ns: 'workshop' }))
    onSuccess()
  } catch (error: unknown) {
    toast.error(
      getErrorMessage(
        error,
        i18n.t('mechanic.taskDetail.lifecycle.toast.taskPauseFailed', { ns: 'workshop' }),
      ),
    )
    onSuccess()
  }
}

export interface ExecuteTaskCompleteParams {
  taskId: string
  completeTask: ReturnType<typeof useCompleteTask>
  flushPendingNotes: () => Promise<boolean>
  onSuccess: () => void
  /** Reloads the task after a refused completion so the open parts show up. */
  refetch?: () => Promise<unknown>
  /** Runs when a retry cannot succeed: parts are open or the order's estimate is not approved. */
  onFailure?: () => void
  showUndoable: ShowUndoableSuccess
  /** Runs after the completion was taken back. */
  onUndone?: () => void
}

export async function executeTaskComplete({
  taskId,
  completeTask,
  flushPendingNotes,
  onSuccess,
  refetch,
  onFailure,
  showUndoable,
  onUndone,
}: ExecuteTaskCompleteParams): Promise<void> {
  if (!(await saveNotesFirst(flushPendingNotes, onFailure))) return
  try {
    await completeTask.mutateAsync({ taskId })
    showUndoable(
      i18n.t('mechanic.taskDetail.lifecycle.toast.taskCompleted', { ns: 'workshop' }),
      taskId,
      'COMPLETE',
      onUndone,
    )
    onSuccess()
  } catch (error: unknown) {
    const code = getErrorCode(error)
    // A mechanic cannot approve or override: the generic advisor copy would send them nowhere.
    toast.error(
      code === ESTIMATE_NOT_APPROVED
        ? i18n.t('mechanic.taskDetail.lifecycle.toast.estimateNotApproved', { ns: 'workshop' })
        : getErrorMessage(
            error,
            i18n.t('mechanic.taskDetail.lifecycle.toast.taskCompleteFailed', { ns: 'workshop' }),
          ),
    )
    if (COMPLETE_DEAD_ENDS.has(code ?? '')) onFailure?.()
    await refetch?.()
  }
}

interface RetrySwitchAsStartParams {
  taskId: string
  startTask: ReturnType<typeof useStartTask>
  refetch: () => Promise<unknown>
  setSwitchRetrying: (retrying: boolean) => void
  onSuccess: () => void
  /** Also book "Kommen" with the start (AUT-1492). */
  clockIn?: boolean
  onAttendanceRequired?: () => void
  showUndoable: ShowUndoableSuccess
}

async function retrySwitchAsStart({
  taskId,
  startTask,
  refetch,
  setSwitchRetrying,
  onSuccess,
  clockIn,
  onAttendanceRequired,
  showUndoable,
}: RetrySwitchAsStartParams): Promise<void> {
  setSwitchRetrying(true)
  try {
    await refetch()
    await startTask.mutateAsync({ taskId, clockIn })
    showUndoable(i18n.t('mechanic.taskDetail.lifecycle.toast.taskStarted', { ns: 'workshop' }), taskId, 'START')
    onSuccess()
  } catch (startError: unknown) {
    if (onAttendanceRequired && getErrorCode(startError) === MECHANIC_ATTENDANCE_REQUIRED) {
      onAttendanceRequired()
      return
    }
    if (getErrorStatus(startError) === 409 && !START_REFUSALS.has(getErrorCode(startError) ?? '')) {
      toast.error(
        i18n.t('mechanic.taskDetail.lifecycle.toast.taskAlreadyInProgress', { ns: 'workshop' }),
      )
      return
    }
    toast.error(
      getErrorMessage(
        startError,
        i18n.t('mechanic.taskDetail.lifecycle.toast.taskStartFailed', { ns: 'workshop' }),
      ),
    )
  } finally {
    setSwitchRetrying(false)
  }
}

export interface ExecuteTaskSwitchParams {
  taskId: string
  reason: SwitchReason
  switchTask: ReturnType<typeof useSwitchTask>
  startTask: ReturnType<typeof useStartTask>
  refetch: () => Promise<unknown>
  flushPendingNotes: () => Promise<boolean>
  setSwitchRetrying: (retrying: boolean) => void
  onSuccess: () => void
  /** Also book "Kommen" with the switch (AUT-1492). */
  clockIn?: boolean
  /** Runs instead of the error toast when the server refused because the mechanic is not clocked in. */
  onAttendanceRequired?: () => void
  showUndoable: ShowUndoableSuccess
}

export async function executeTaskSwitch({
  taskId,
  reason,
  switchTask,
  startTask,
  refetch,
  flushPendingNotes,
  setSwitchRetrying,
  onSuccess,
  clockIn,
  onAttendanceRequired,
  showUndoable,
}: ExecuteTaskSwitchParams): Promise<void> {
  if (!(await saveNotesFirst(flushPendingNotes, onSuccess))) return
  setSwitchRetrying(false)

  try {
    await switchTask.mutateAsync({
      taskId,
      payload: { previousPauseReason: reason, clockIn },
    })
    showUndoable(i18n.t('mechanic.taskDetail.lifecycle.toast.taskSwitched', { ns: 'workshop' }), taskId, 'START')
    onSuccess()
  } catch (error: unknown) {
    // Attendance is also a 409: check its code first so it is not read as "another task runs".
    if (onAttendanceRequired && getErrorCode(error) === MECHANIC_ATTENDANCE_REQUIRED) {
      onAttendanceRequired()
      return
    }
    if (getErrorStatus(error) === 409 && !START_REFUSALS.has(getErrorCode(error) ?? '')) {
      await retrySwitchAsStart({
        taskId,
        startTask,
        refetch,
        setSwitchRetrying,
        onSuccess,
        clockIn,
        onAttendanceRequired,
        showUndoable,
      })
      return
    }

    toast.error(
      getErrorMessage(
        error,
        i18n.t('mechanic.taskDetail.lifecycle.toast.taskSwitchFailed', { ns: 'workshop' }),
      ),
    )
  }
}

/** A dialog stays busy while the open note is saved and while its own request runs. */
function useNotesFlushState(flushPendingNotes: () => Promise<boolean>) {
  const [savingNotes, setSavingNotes] = useState(false)

  const flushNotes = async () => {
    setSavingNotes(true)
    try {
      return await flushPendingNotes()
    } finally {
      setSavingNotes(false)
    }
  }

  const busy = (...requests: { isPending: boolean }[]) => savingNotes || requests.some((request) => request.isPending)

  return { savingNotes, flushNotes, busy }
}

export function useTaskLifecycle({
  taskId,
  refetch,
  runningTask,
  flushPendingNotes,
  onCompleted,
}: UseTaskLifecycleOptions) {
  const startTask = useStartTask()
  const switchTask = useSwitchTask()
  const pauseTask = usePauseTask()
  const completeTask = useCompleteTask()
  const showUndoable = useTaskUndoToast()

  const [pauseDialogOpen, setPauseDialogOpen] = useState(false)
  const [switchDialogOpen, setSwitchDialogOpen] = useState(false)
  // No preselection: the mechanic picks the reason (AUT-2612), the server rejects a switch without one.
  const [selectedSwitchReason, setSelectedSwitchReason] = useState<SwitchReason | null>(null)
  const [switchRetrying, setSwitchRetrying] = useState(false)
  const [completeDialogOpen, setCompleteDialogOpen] = useState(false)
  const [clockInStartOpen, setClockInStartOpen] = useState(false)
  // What the "Kommen und starten" sheet confirms: a plain start or a switch from the running task.
  const [clockInForSwitch, setClockInForSwitch] = useState(false)
  const queryClient = useQueryClient()
  const [justCompleted, setJustCompleted] = useState(false)
  const { savingNotes, flushNotes, busy } = useNotesFlushState(flushPendingNotes)

  const openSwitchDialog = () => {
    setSelectedSwitchReason(null)
    setSwitchRetrying(false)
    setSwitchDialogOpen(true)
  }

  const handleStart = async () => {
    if (runningTask) {
      openSwitchDialog()
      return
    }
    await executeTaskStart({
      taskId,
      startTask,
      showUndoable,
      refetch,
      onOtherTaskRunning: openSwitchDialog,
      onAttendanceRequired: () => askClockIn(false),
    })
  }

  // Literal key (= hrKeys.all): importing @/api/hr would pull it into the startup bundle.
  const reloadAttendance = () => void queryClient.invalidateQueries({ queryKey: ['hr'] })

  const askClockIn = (forSwitch: boolean) => {
    setClockInForSwitch(forSwitch)
    setClockInStartOpen(true)
  }

  // AUT-1492: one tap books "Kommen" and starts (or switches to) the task; the sheet stays open on failure.
  const handleClockInStart = async () => {
    if (clockInForSwitch && selectedSwitchReason) {
      await executeTaskSwitch({
        taskId,
        reason: selectedSwitchReason,
        switchTask,
        startTask,
        showUndoable,
        refetch,
        flushPendingNotes: flushNotes,
        setSwitchRetrying,
        clockIn: true,
        onSuccess: () => {
          setClockInStartOpen(false)
          setSwitchDialogOpen(false)
        },
      })
      reloadAttendance()
      return
    }
    await executeTaskStart({
      taskId,
      startTask,
      showUndoable,
      refetch,
      clockIn: true,
      onStarted: () => setClockInStartOpen(false),
      onOtherTaskRunning: () => {
        setClockInStartOpen(false)
        openSwitchDialog()
      },
    })
    // Also after a refusal: leave booked in the meantime then shows in the open sheet (AUT-3004).
    reloadAttendance()
  }

  const handleSwitchConfirm = async () => {
    if (!selectedSwitchReason) return
    await executeTaskSwitch({
      taskId,
      reason: selectedSwitchReason,
      switchTask,
      startTask,
      showUndoable,
      refetch,
      flushPendingNotes: flushNotes,
      setSwitchRetrying,
      onSuccess: () => setSwitchDialogOpen(false),
      onAttendanceRequired: () => {
        setSwitchDialogOpen(false)
        askClockIn(true)
      },
    })
  }

  const handlePauseConfirm = async (reason: PauseReason, note?: string) => {
    await executeTaskPause({
      taskId,
      reason,
      note,
      pauseTask,
      flushPendingNotes: flushNotes,
      onSuccess: () => setPauseDialogOpen(false),
    })
  }

  const handleComplete = async () => {
    await executeTaskComplete({
      taskId,
      completeTask,
      showUndoable,
      onUndone: () => setJustCompleted(false),
      flushPendingNotes: flushNotes,
      refetch,
      onFailure: () => setCompleteDialogOpen(false),
      onSuccess: () => {
        setCompleteDialogOpen(false)
        onCompleted?.()
        setJustCompleted(true)
      },
    })
  }

  return {
    startTask,
    switchTask,
    pauseTask,
    completeTask,
    savingNotes,
    pending: {
      start: busy(startTask, switchTask),
      switch: busy(switchTask, startTask),
      pause: busy(pauseTask),
      complete: busy(completeTask),
    },
    completeDialogOpen,
    justCompleted,
    setCompleteDialogOpen,
    pauseDialogOpen,
    setPauseDialogOpen,
    switchDialogOpen,
    setSwitchDialogOpen,
    selectedSwitchReason,
    setSelectedSwitchReason,
    switchRetrying,
    setSwitchRetrying,
    clockInStartOpen,
    setClockInStartOpen,
    handleStart,
    handleClockInStart,
    handleSwitchConfirm,
    handlePauseConfirm,
    handleComplete,
  }
}
