import type { MechanicTaskDetail } from '@/api/mechanic'

type TaskStatus = MechanicTaskDetail['taskStatus']

export type TaskCapabilityInput = {
  taskStatus: TaskStatus
  hasOpenLaborEntry: boolean
}

export function getTaskCapabilities({
  taskStatus,
  hasOpenLaborEntry,
}: TaskCapabilityInput) {
  const isNotStarted = taskStatus === 'NOT_STARTED'
  const isPaused =
    taskStatus === 'PAUSED' ||
    taskStatus === 'WAITING_PARTS' ||
    taskStatus === 'WAITING_CUSTOMER'
  const isInProgress = taskStatus === 'IN_PROGRESS'
  const isDone = taskStatus === 'DONE'
  const isClockedOutInProgress = isInProgress && !hasOpenLaborEntry
  const canStart = isNotStarted || isPaused || isClockedOutInProgress

  return {
    canStart,
    canPause: isInProgress && hasOpenLaborEntry,
    canComplete: isInProgress,
    isDone,
    isNotStarted,
  }
}

export type TaskCapabilities = ReturnType<typeof getTaskCapabilities>

export type TaskHeaderActionState = Pick<
  TaskCapabilities,
  'canStart' | 'canPause' | 'canComplete' | 'isNotStarted'
> & {
  /** Open part lines block completing; the button stays visible but disabled. */
  completeBlocked: boolean
  startPending: boolean
  pausePending: boolean
  completePending: boolean
}

export type TaskHeaderActionHandlers = {
  onStart: () => void
  onOpenPause: () => void
  onComplete: () => void
}

type TaskLifecyclePendingSource = {
  startTask: { isPending: boolean }
  pauseTask: { isPending: boolean }
  completeTask: { isPending: boolean }
}

export function buildTaskHeaderActionState(
  capabilities: TaskCapabilities,
  lifecycle: TaskLifecyclePendingSource,
  completeBlocked = false,
): TaskHeaderActionState {
  return {
    canStart: capabilities.canStart,
    canPause: capabilities.canPause,
    canComplete: capabilities.canComplete,
    isNotStarted: capabilities.isNotStarted,
    completeBlocked,
    startPending: lifecycle.startTask.isPending,
    pausePending: lifecycle.pauseTask.isPending,
    completePending: lifecycle.completeTask.isPending,
  }
}
