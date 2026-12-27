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
import type { SafetyDefectAnswer } from '@/features/workshop/safety-defect/safety-answer'
import { askFinishOrder, askTaskPartsBlocked, completesOrder, needsPartsBlockedDialog } from '@/features/workshop/finish-order-gate'
import { estimateApprovalGate } from '@/features/workshop/estimate-approval-gate'
import { askStockPrepFeeCosts } from '@/features/workshop/stock-prep-fee-costs'
import type { EstimateApprovalGate } from '@/features/workshop/estimate-approval-store'

interface UseWorkshopTaskActionsOptions {
  order: WorkshopOrder
  isLocked: boolean
  tasks: WorkshopTask[]
  hasIssuedInvoice: boolean
  expandedTaskId: string | null
  onExpandedTaskIdChange: (taskId: string | null) => void
  clearTaskLineItemOverrides: (taskId: string) => void
  pickerl: { available?: boolean; canManagePickerl: boolean; offerRecording: () => void }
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
  hasIssuedInvoice,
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
  const [newTaskPickerl, setNewTaskPickerl] = useState(false)
  const [taskPendingDelete, setTaskPendingDelete] = useState<WorkshopTask | null>(null)
  const [isAddingTask, setIsAddingTask] = useState(false)
  const isAddingRef = useRef(false)

  const canDeleteTasks = !isLocked && !hasIssuedInvoice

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
        ...(newTaskPickerl && { isPickerl: true }),
      })
      setNewTaskTitle('')
      setNewTaskPickerl(false)
      onExpandedTaskIdChange(created.id)
      toast.success(t('orderDetail.toast.taskCreated'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('orderDetail.toast.taskCreateFailed')))
    } finally {
      isAddingRef.current = false
      setIsAddingTask(false)
    }
  }

  /** Ticking §57a proposes its title; unticking takes the proposal back. */
  const chooseNewTaskPickerl = (checked: boolean) => {
    setNewTaskPickerl(checked)
    setNewTaskTitle((title) => {
      if (checked) return title.trim() ? title : PICKERL_TASK_TITLE
      return title === PICKERL_TASK_TITLE ? '' : title
    })
  }

  const sendTaskStatus = async (
    taskId: string,
    status: WorkshopTaskStatus,
    reason?: string,
    notifyCustomer?: true,
    safetyDefectAnswer?: SafetyDefectAnswer,
  ) => {
    if (isLocked) return
    const task = tasks.find((candidate) => candidate.id === taskId)
    const resume = (reasonText?: string) => sendTaskStatus(taskId, status, reasonText ?? '', notifyCustomer, safetyDefectAnswer)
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
        onFeeCostMissing: (resumeSave: () => void) => askStockPrepFeeCosts(order.id, resumeSave),
        reason: reason || undefined,
        onNotApproved: (estimateNumber) => void estimateGate.request({ orderId: order.id, estimateNumber, resume }),
      },
      notifyCustomer,
      undefined,
      safetyDefectAnswer,
    )
    if (!saved) return
    if (status === 'DONE' && task?.is_pickerl && pickerl.canManagePickerl) {
      pickerl.offerRecording()
    }
  }

  /** Checking off the last open task finishes the order: announce that first, nothing is sent until it is confirmed. */
  const changeTaskStatus = async (taskId: string, status: WorkshopTaskStatus, reason?: string) => {
    // The server refuses a task with open parts: name them with their next step instead of sending the update.
    // The last task shows them in the finish dialog, which then offers no "Fertigmelden".
    if (!isLocked && needsPartsBlockedDialog(tasks, taskId, status)) {
      await askTaskPartsBlocked({ ...order, tasks }, taskId)
      return
    }
    if (isLocked || reason !== undefined || !completesOrder(tasks, taskId, status)) {
      await sendTaskStatus(taskId, status, reason)
      return
    }
    const decision = await askFinishOrder({ ...order, tasks }, taskId)
    if (!decision) return
    const notify = decision.notifyCustomer ? true : undefined
    await sendTaskStatus(taskId, status, decision.estimateOverrideReason, notify, decision.safetyDefectAnswer)
  }

  const toggleTask = async (taskId: string, checked: boolean) => {
    await changeTaskStatus(taskId, checked ? 'DONE' : 'IN_PROGRESS')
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
    pickerlOption: pickerl.available ? { checked: newTaskPickerl, onChange: chooseNewTaskPickerl } : undefined,
    canDeleteTasks,
    isDeletingTask: deleteTask.isPending,
    isAddingTask,
    taskPendingDelete,
    cancelDeleteTask: () => setTaskPendingDelete(null),
    addTask,
    toggleTask,
    changeTaskStatus,
    requestDeleteTask,
    confirmDeleteTask,
  }
}
