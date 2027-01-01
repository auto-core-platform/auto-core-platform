import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWorkshopResources } from '@/api/workshop'
import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { InlineEditCommandPicker } from '@/components/inline-edit/InlineEditCommandPicker'
import { isTaskMechanicLockedStatus } from '@/features/actions/task-mechanic-actions'
import { cn } from '@/lib/utils'
import { useChangeTaskMechanic } from './use-change-task-mechanic'

const LIKE_ORDER = 'order'

type TaskMechanicControlProps = {
  order: WorkshopOrder
  task: WorkshopTask
}

/**
 * AUT-4739: who does the task, a cell of the task table. Without an own mechanic it shows the one of the order; changing
 * takes the same right as the mechanic of the order.
 */
export function TaskMechanicControl({ order, task }: TaskMechanicControlProps) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const { data: resources } = useWorkshopResources()
  const { change, pendingTaskId } = useChangeTaskMechanic(order.id)

  const ownId = task.mechanic_id ?? null
  const effectiveId = ownId ?? order.mechanicId ?? order.mechanic_id ?? null
  const mechanics = resources?.mechanics ?? []
  // Without `workshop.board.read` the names are unknown: never claim "unassigned" then.
  const nameFallback = effectiveId ? t('orderHeader.notSet') : t('orderHeader.unassigned')
  const assignHint = effectiveId ? null : t('taskList.mechanic.assign')
  const name = mechanics.find((mechanic) => mechanic.id === effectiveId)?.name ?? nameFallback
  const tone = effectiveId ? 'text-foreground' : 'text-muted-foreground'
  const editable = can(access, 'workshop.board.assign') && !isTaskMechanicLockedStatus(order.status)
  const label = t('taskList.mechanic.label')
  const ariaLabel = t('taskList.mechanic.aria', { name })

  return (
    <div className="inline-flex min-w-0 max-w-full items-center text-sm @min-[51.75rem]/lines:flex" title={name} data-testid={`task-mechanic-${task.id}`}>
      {editable ? (
        <InlineEditCommandPicker
          // No own mechanic is no option of the list, so the closed control shows the name of the order's one.
          value={ownId ?? ''}
          options={[
            { value: LIKE_ORDER, label: t('taskList.mechanic.likeOrder') },
            ...mechanics
              .filter((mechanic) => mechanic.isActive)
              .map((mechanic) => ({ value: mechanic.id, label: mechanic.name })),
          ]}
          saveMode="server-confirmed"
          pending={pendingTaskId === task.id}
          ariaLabel={ariaLabel}
          listLabel={label}
          emptyText={assignHint ?? name}
          className={cn('h-8 w-auto @min-[51.75rem]/lines:-ml-2 @min-[51.75rem]/lines:max-w-[calc(100%+0.5rem)] min-w-0 max-w-full gap-1 border-transparent bg-transparent pl-2 pr-1 hover:border-input pointer-coarse:h-11', tone)}
          testId={`task-mechanic-picker-${task.id}`}
          onSave={(next) => change(task.id, next === LIKE_ORDER ? null : next)}
        />
      ) : (
        <span className={cn('min-w-0 truncate', tone)}>{name}</span>
      )}
    </div>
  )
}
