import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { createLineMarkActions, createLineOrderActions, createTaskOrderActions } from '@/features/actions/task-order-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { withoutCancelledLineItems } from '@/lib/cancelled-line-item'
import { useChangeTaskOrder } from './use-change-task-order'
import { useLineOrderSteps } from './use-line-arrangement'
import { useLineMarkSteps } from './use-line-marks'

/** Publishes "move a task", "copy or move a line" and the line marks to Cmd+K for the order on screen; renders nothing. */
export function TaskOrderPaletteActions({ order, tasks, readOnly }: { order: WorkshopOrder; tasks: WorkshopTask[]; readOnly: boolean }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const { move } = useChangeTaskOrder(order.id, tasks.map((task) => task.id))
  const { pending, copyLine, moveLine } = useLineOrderSteps(order.id)
  const { pending: marking, setLineFree, confirmFitment } = useLineMarkSteps(order.id)
  const record = useMemo(() => ({ id: order.id }), [order.id])
  const runContext = useMemo(
    () => ({ moveTask: move, copyLine, moveLine, setLineFree, confirmFitment }),
    [confirmFitment, copyLine, move, moveLine, setLineFree],
  )
  const definitions = useMemo(() => {
    const lineTasks = tasks.map((task) => ({ id: task.id, title: task.title, lines: withoutCancelledLineItems(task.lineItems ?? []) }))
    return [
      ...createTaskOrderActions(tasks, readOnly, { action: t('taskList.moveTaskAction'), up: t('taskList.moveTaskUp'), down: t('taskList.moveTaskDown') }),
      ...createLineOrderActions(lineTasks, readOnly || pending, {
        copy: t('taskLineEditor.copyLineAction'),
        move: t('taskLineEditor.moveLineAction'),
        up: t('taskLineEditor.moveUp'),
        down: t('taskLineEditor.moveDown'),
      }),
      ...createLineMarkActions(lineTasks, readOnly || marking, {
        free: t('taskLineEditor.markFreeAction'),
        unfree: t('taskLineEditor.removeFreeAction'),
        fitment: t('taskLineEditor.confirmFitment'),
      }),
    ]
  }, [marking, pending, readOnly, t, tasks])
  usePublishCurrentRecordActions('workshop_order', record, definitions, runContext, access, order.order_number ?? order.id)
  return null
}
