import { useTranslation } from 'react-i18next'

import type { WorkshopTask } from '@/api/types'
import { useNow } from '@/hooks/use-now'
import { billedHours, clockedHours, HOURS_FORMAT, isClockRunning, plannedHours } from '@/features/workshop/clocked-time'
import { formatNumber } from '@/lib/format'

/** AUT-4060 "Soll · Gestempelt · Verrechnet" of a task with clocked time. */
export function TaskClockedLine({ task }: { task: WorkshopTask }) {
  const { t } = useTranslation('workshop')
  const running = isClockRunning(task)
  const now = useNow(running)
  const clocked = clockedHours(task, now)
  if (!running && clocked <= 0) return null
  const planned = plannedHours(task)
  const hours = (value: number) => formatNumber(value, HOURS_FORMAT)

  return (
    <p className='pl-5 text-xs tabular-nums text-muted-foreground' data-testid={`task-clocked-${task.id}`}>
      {t('taskList.clocked.line', { planned: planned > 0 ? hours(planned) : '–', clocked: hours(clocked), billed: hours(billedHours(task)) })}
      {planned > 0 && clocked > planned ? (
        <span className='font-medium text-warning'> · {t('taskList.clocked.over', { hours: hours(clocked - planned) })}</span>
      ) : null}
      {running ? <span className='font-medium text-warning'> · {t('taskList.clocked.running')}</span> : null}
    </p>
  )
}
