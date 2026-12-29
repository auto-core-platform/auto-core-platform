import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { createTaskOrderActions } from '@/features/actions/task-order-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { useChangeTaskOrder } from './use-change-task-order'

/** Publishes "move a task up or down" to Cmd+K for the order on screen; renders nothing. */
export function TaskOrderPaletteActions({ order, tasks, readOnly }: { order: WorkshopOrder; tasks: WorkshopTask[]; readOnly: boolean }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const { move } = useChangeTaskOrder(order.id, tasks.map((task) => task.id))
  const record = useMemo(() => ({ id: order.id }), [order.id])
  const runContext = useMemo(() => ({ moveTask: move }), [move])
  const definitions = useMemo(
    () => createTaskOrderActions(tasks, readOnly, { action: t('taskList.moveTaskAction'), up: t('taskList.moveTaskUp'), down: t('taskList.moveTaskDown') }),
    [readOnly, t, tasks],
  )
  usePublishCurrentRecordActions('workshop_order', record, definitions, runContext, access, order.order_number ?? order.id)
  return null
}
