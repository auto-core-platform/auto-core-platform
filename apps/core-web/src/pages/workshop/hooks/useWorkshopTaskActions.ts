import { useFocusTaskPositionSearch } from './useFocusTaskPositionSearch'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useCreateWorkshopTask,
  useDeleteWorkshopTask,
  useUpdateWorkshopTask,
} from '@/api/workshop'
import type { WorkshopOrder, WorkshopTask, WorkshopTaskStatus } from '@/api/types'
import { runUpdateWorkshopOrderTaskStatus } from '@/features/actions/work-order-row-actions'
import { PICKERL_TASK_TITLE } from '@/features/workshop/pickerl.constants'
import { getErrorMessage } from '@/lib/error-utils'
import { estimateApprovalGate } from '@/features/workshop/estimate-approval-gate'
import type { EstimateApprovalGate } from '@/features/workshop/estimate-approval-store'

interface UseWorkshopTaskActionsOptions {
  order: WorkshopOrder
  isLocked: boolean
  tasks: WorkshopTask[]
  hasLinkedInvoice: boolean
  expandedTaskId: string | null
  onExpandedTaskIdChange: (taskId: string | null) => void
  clearTaskLineItemOverrides: (taskId: string) => void
  pickerl: { canManagePickerl: boolean; offerRecording: () => void }
}

/** Setting this task to DONE leaves no other task open, which completes the order. */
function completesOrder(tasks: WorkshopTask[], taskId: string, status: WorkshopTaskStatus): boolean {
  return status === 'DONE' && tasks.every((task) => task.id === taskId || task.status === 'DONE')
}

/** True when the question about the unapproved estimate is shown instead of sending the update. */
function askAboutEstimateFirst(input: {
  gate: EstimateApprovalGate | undefined
  orderId: string
  tasks: WorkshopTask[]
  taskId: string
  status: WorkshopTaskStatus
  reason: string | undefined
  resume: (reason?: string) => Promise<void>
}): Promise<boolean> {
  const { gate, orderId, tasks, taskId, status, reason, resume } = input
  if (!gate || reason !== undefined || !completesOrder(tasks, taskId, status)) return Promise.resolve(false)
  return gate.intercept(orderId, resume)
}

/** Adding, completing, annotating and deleting the repair tasks of an order. Locked orders ignore every change. */
export function useWorkshopTaskActions({
  order,
  isLocked,
  tasks,
  hasLinkedInvoice,
  expandedTaskId,
  onExpandedTaskIdChange,
  clearTaskLineItemOverrides,
  pickerl,
}: UseWorkshopTaskActionsOptions) {
  const estimateGate = estimateApprovalGate
  useFocusTaskPositionSearch(onExpandedTaskIdChange)
  const { t } = useTranslation('workshop')
  const createTask = useCreateWorkshopTask()
  const deleteTask = useDeleteWorkshopTask()
  const updateTask = useUpdateWorkshopTask()
  const [newTaskTitle, setNewTaskTitle] = useState('')
  const [taskPendingDelete, setTaskPendingDelete] = useState<WorkshopTask | null>(null)
  const [pendingFinish, setPendingFinish] = useState<{ taskId: string; status: WorkshopTaskStatus } | null>(null)
  const [isAddingTask, setIsAddingTask] = useState(false)
  const isAddingRef = useRef(false)

  const canDeleteTasks = !isLocked && !hasLinkedInvoice

  const addTask = async () => {
    if (isLocked || isAddingRef.current || isAddingTask) return
    const title = newTaskTitle.trim()
    if (!title) return

    isAddingRef.current = true
    setIsAddingTask(true)
    try {
      const created = await createTask.mutateAsync({
        orderId: order.id,
        title,
      })
      setNewTaskTitle('')
      onExpandedTaskIdChange(created.id)
      toast.success(t('orderDetail.toast.taskCreated'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('orderDetail.toast.taskCreateFailed')))
    } finally {
      isAddingRef.current = false
      setIsAddingTask(false)
    }
  }

  const sendTaskStatus = async (taskId: string, status: WorkshopTaskStatus, reason?: string) => {
    if (isLocked) return
    const task = tasks.find((candidate) => candidate.id === taskId)
    const resume = (reasonText?: string) => sendTaskStatus(taskId, status, reasonText ?? '')
    // Ask before sending, so the refusal of the server stays a backstop.
    if (await askAboutEstimateFirst({ gate: estimateGate, orderId: order.id, tasks, taskId, status, reason, resume })) return
    const saved = await runUpdateWorkshopOrderTaskStatus(
      order.id,
      taskId,
      status,
      updateTask.mutateAsync,
      t,
      task?.status,
      estimateGate && {
        reason: reason || undefined,
        onNotApproved: (estimateNumber) => void estimateGate.request({ orderId: order.id, estimateNumber, resume }),
      },
    )
    if (!saved) return
    if (status === 'DONE' && task?.title === PICKERL_TASK_TITLE && pickerl.canManagePickerl) {
      pickerl.offerRecording()
    }
  }

  /** Checking off the last open task finishes the order: announce that first, nothing is sent until it is confirmed. */
  const changeTaskStatus = async (taskId: string, status: WorkshopTaskStatus, reason?: string) => {
    if (!isLocked && reason === undefined && completesOrder(tasks, taskId, status)) {
      setPendingFinish({ taskId, status })
      return
    }
    await sendTaskStatus(taskId, status, reason)
  }

  const confirmFinishOrder = async () => {
    if (!pendingFinish) return
    const { taskId, status } = pendingFinish
    setPendingFinish(null)
    await sendTaskStatus(taskId, status)
  }

  const toggleTask = async (taskId: string, checked: boolean) => {
    await changeTaskStatus(taskId, checked ? 'DONE' : 'IN_PROGRESS')
  }

  const changeMechanicNotes = async (taskId: string, notes: string) => {
    if (isLocked) return
    try {
      await updateTask.mutateAsync({
        orderId: order.id,
        taskId,
        mechanicNotes: notes,
      })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('orderDetail.toast.mechanicNotesUpdateFailed')))
    }
  }

  const requestDeleteTask = (taskId: string) => {
    const task = tasks.find((existingTask) => existingTask.id === taskId)
    if (task) {
      setTaskPendingDelete(task)
    }
  }

  const confirmDeleteTask = async () => {
    if (!taskPendingDelete || !canDeleteTasks) return

    try {
      await deleteTask.mutateAsync({
        orderId: order.id,
        taskId: taskPendingDelete.id,
      })
      if (expandedTaskId === taskPendingDelete.id) {
        onExpandedTaskIdChange(null)
      }
      clearTaskLineItemOverrides(taskPendingDelete.id)
      setTaskPendingDelete(null)
      toast.success(t('orderDetail.toast.taskDeleted'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('orderDetail.toast.taskDeleteFailed')))
    }
  }

  return {
    newTaskTitle,
    setNewTaskTitle,
    canDeleteTasks,
    isDeletingTask: deleteTask.isPending,
    isAddingTask,
    taskPendingDelete,
    taskPendingFinish: pendingFinish ? (tasks.find((task) => task.id === pendingFinish.taskId) ?? null) : null,
    cancelFinishOrder: () => setPendingFinish(null),
    confirmFinishOrder: () => void confirmFinishOrder(),
    cancelDeleteTask: () => setTaskPendingDelete(null),
    addTask,
    toggleTask,
    changeTaskStatus,
    changeMechanicNotes,
    requestDeleteTask,
    confirmDeleteTask,
  }
}
