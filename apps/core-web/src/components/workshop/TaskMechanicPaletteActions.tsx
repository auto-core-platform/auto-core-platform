import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useWorkshopResources } from '@/api/workshop'
import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { createTaskMechanicAction, isTaskMechanicLockedStatus } from '@/features/actions/task-mechanic-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { useChangeTaskMechanic } from './use-change-task-mechanic'

/** Publishes "change the mechanic of a task" to Cmd+K for the order on screen; renders nothing. */
export function TaskMechanicPaletteActions({ order, tasks }: { order: WorkshopOrder; tasks: WorkshopTask[] }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const { data: resources } = useWorkshopResources()
  const { change } = useChangeTaskMechanic(order.id)
  const record = useMemo(() => ({ id: order.id }), [order.id])
  const runContext = useMemo(() => ({ changeMechanic: change }), [change])
  const definitions = useMemo(
    () => [
      createTaskMechanicAction(
        tasks,
        isTaskMechanicLockedStatus(order.status),
        resources?.mechanics.filter((mechanic) => mechanic.isActive) ?? [],
        { action: t('taskList.mechanic.action'), likeOrder: t('taskList.mechanic.likeOrder') },
      ),
    ],
    [order.status, resources, t, tasks],
  )
  usePublishCurrentRecordActions('workshop_order', record, definitions, runContext, access, order.order_number ?? order.id)
  return null
}
