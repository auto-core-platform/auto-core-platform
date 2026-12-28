import { useState, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatTimeInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import type { BoardOrder } from '@/api/workshop'

type BoardTask = BoardOrder['tasks'][number]

export function summarizeTasks(tasks: BoardTask[]) {
  const done = tasks.filter((task) => task.status === 'DONE').length
  const running = tasks.find((task) => task.runningSince) ?? null
  const paused = tasks.find((task) => task.status !== 'DONE' && task.pauseReason) ?? null
  return { done, total: tasks.length, running, paused }
}

/** "+2 · 0/3": further works and the progress, after the first work's title. */
function workSuffix(done: number, total: number): string {
  const more = total > 1 ? `+${total - 1} ` : ''
  return `${more}· ${done}/${total}`
}

function usePauseReasonLabel() {
  const { t } = useTranslation('workshop')
  return (reason: NonNullable<BoardTask['pauseReason']>): string => {
    switch (reason) {
      case 'WAITING_PARTS': return t('orderCard.pauseReasons.WAITING_PARTS')
      case 'WAITING_CUSTOMER': return t('orderCard.pauseReasons.WAITING_CUSTOMER')
      case 'ATTENDANCE_PUNCH': return t('orderCard.pauseReasons.ATTENDANCE_PUNCH')
      case 'AUTO_SHIFT_CLOSE': return t('orderCard.pauseReasons.AUTO_SHIFT_CLOSE')
      case 'SWITCHED_TO_HIGHER_PRIORITY': return t('orderCard.pauseReasons.SWITCHED_TO_HIGHER_PRIORITY')
      default: return t('orderCard.pauseReasons.OTHER')
    }
  }
}

function useTaskStatusLabel() {
  const { t } = useTranslation('workshop')
  return (status: BoardTask['status']): string => {
    switch (status) {
      case 'DONE': return t('orderCard.taskStatus.DONE')
      case 'IN_PROGRESS': return t('orderCard.taskStatus.IN_PROGRESS')
      case 'PAUSED': return t('orderCard.taskStatus.PAUSED')
      case 'WAITING_PARTS': return t('orderCard.taskStatus.WAITING_PARTS')
      case 'WAITING_CUSTOMER': return t('orderCard.taskStatus.WAITING_CUSTOMER')
      default: return t('orderCard.taskStatus.NOT_STARTED')
    }
  }
}

function stop(event: SyntheticEvent) {
  event.stopPropagation()
}

export function WorkshopOrderProgress({ order }: { order: BoardOrder }) {
  const { t } = useTranslation('workshop')
  const pauseLabel = usePauseReasonLabel()
  const statusLabel = useTaskStatusLabel()
  const [open, setOpen] = useState(false)
  const { done, total, running, paused } = summarizeTasks(order.tasks)
  if (total === 0) return null
  const listId = `order-card-tasks-${order.id}`

  return (
    <div className="mt-2" data-testid={`order-card-progress-${order.id}`}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <p
            data-testid={`order-card-progress-count-${order.id}`}
            title={order.tasks[0].title}
            className="flex gap-1 text-xs font-medium"
          >
            <span className="truncate">{order.tasks[0].title}</span>
            <span className="shrink-0 tabular-nums">{workSuffix(done, total)}</span>
          </p>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            aria-label={t('orderCard.progressAria', { done, total })}
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div className="h-full bg-success" style={{ width: `${(done / total) * 100}%` }} />
          </div>
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={t('orderCard.tasksToggle')}
          className="flex min-h-11 min-w-11 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setOpen((value) => !value)}
          onMouseDown={stop}
          onPointerDown={stop}
          onTouchStart={stop}
        >
          <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
        </button>
      </div>
      {running?.runningSince ? (
        <p data-testid={`order-card-running-${order.id}`} className="text-xs text-muted-foreground break-words">
          {t('orderCard.runningSince', {
            time: formatTimeInZone(running.runningSince, DEFAULT_TIME_ZONE) ?? '',
            name: running.runningMechanicName ?? t('orderCard.unknownMechanic'),
          })}
        </p>
      ) : null}
      {paused?.pauseReason ? (
        <p data-testid={`order-card-paused-${order.id}`} className="text-xs font-medium text-foreground break-words">
          {t('orderCard.paused', {
            reason: paused.pauseNote ? `${pauseLabel(paused.pauseReason)}: ${paused.pauseNote}` : pauseLabel(paused.pauseReason),
          })}
        </p>
      ) : null}
      {open ? (
        <ul id={listId} className="mt-1 space-y-0.5 text-xs">
          {order.tasks.map((task) => (
            <li key={task.id} className="flex justify-between gap-2">
              <span className="break-words">{task.title}</span>
              <span className="text-muted-foreground">{statusLabel(task.status)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
