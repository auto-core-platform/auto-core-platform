import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle, Pause, Play } from 'lucide-react'
import type { MechanicTaskDetail } from '@/api/mechanic'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useLiveLaborMinutes } from '../hooks/useLiveLaborMinutes'
import { useTaskBarVisible } from '../hooks/useTaskBarVisible'
import { formatLaborActual, formatLaborHours, isLaborMinutesDisplay, laborTotalKey, plannedLaborHours } from '../labor-time'
import type { TaskHeaderActionHandlers, TaskHeaderActionState } from '../task-capabilities'

type LiveLabor = ReturnType<typeof useLiveLaborMinutes>

type TaskStickyBarProps = {
  task: MechanicTaskDetail
  isDone: boolean
  actionState: TaskHeaderActionState
  actionHandlers: TaskHeaderActionHandlers
}

const TOAST_CLEARANCE_VAR = '--sticky-bottom-chrome-h'
const BAR_HEIGHT = '4rem'

/** AUT-3211: plate, title, time and the main action stay on screen once the page header is scrolled away. */
export function TaskStickyBar(props: TaskStickyBarProps) {
  const visible = useTaskBarVisible(`${props.task.taskId}:${props.isDone}`)
  // Read here, not in the content: the clock starts with the task data, not when the bar appears.
  const labor = useLiveLaborMinutes(props.task)
  return visible ? <TaskStickyBarContent {...props} labor={labor} /> : null
}

function TaskStickyBarContent({ task, isDone, actionState, actionHandlers, labor }: TaskStickyBarProps & { labor: LiveLabor }) {
  const { t } = useTranslation('workshop')

  const vehicleName = task.vehicle.plate || formatVehicleLabel(task.vehicle)

  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty(TOAST_CLEARANCE_VAR, BAR_HEIGHT)
    return () => {
      root.style.removeProperty(TOAST_CLEARANCE_VAR)
    }
  }, [])

  return (
    <section
      aria-label={t('mechanic.taskDetail.stickyBar.aria')}
      className="fixed inset-x-0 bottom-[var(--phone-nav-h)] z-30 !mt-0 h-16 border-t border-border bg-background shadow-sm"
    >
      <div className="mx-auto flex h-full max-w-3xl items-center gap-2 px-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{vehicleName}</p>
          <p className="truncate text-xs">{task.taskTitle}</p>
          <StickyBarTime task={task} labor={labor} />
        </div>
        {isDone ? null : <StickyBarActions vehicle={vehicleName} state={actionState} handlers={actionHandlers} />}
      </div>
    </section>
  )
}

function StickyBarTime({ task, labor }: { task: MechanicTaskDetail; labor: LiveLabor }) {
  const { t, i18n } = useTranslation('workshop')
  const { running, minutes } = labor
  if (!running && minutes === 0) return null

  const plannedHours = plannedLaborHours(task.lineItems)
  return (
    <p className="truncate text-xs text-muted-foreground">
      {t(laborTotalKey(isLaborMinutesDisplay(minutes), plannedHours > 0), {
        actual: formatLaborActual(minutes, i18n.language),
        planned: formatLaborHours(plannedHours, i18n.language),
      })}
    </p>
  )
}

type StickyBarActionsProps = { vehicle: string; state: TaskHeaderActionState; handlers: TaskHeaderActionHandlers }

/** The header holds the same actions: the bar's names carry the vehicle to tell them apart. */
function StickyBarActions({ vehicle, state, handlers }: StickyBarActionsProps) {
  const { t } = useTranslation('workshop')
  const named = (label: string) => `${label}, ${vehicle}`
  const startLabel = state.isNotStarted ? t('mechanic.taskDetail.header.start') : t('mechanic.taskDetail.header.resume')
  return (
    <>
      {state.canPause ? (
        <Button
          variant="outline"
          onClick={handlers.onOpenPause}
          disabled={state.pausePending}
          aria-label={named(t('mechanic.taskDetail.header.pause'))}
          className="min-h-11 min-w-11 shrink-0 px-0"
        >
          <Pause className="h-4 w-4" aria-hidden="true" />
        </Button>
      ) : null}
      {state.canStart ? (
        <Button onClick={handlers.onStart} disabled={state.startPending} aria-label={named(startLabel)} className="min-h-11 shrink-0 gap-2">
          <Play className="h-4 w-4" aria-hidden="true" />
          {startLabel}
        </Button>
      ) : (
        <StickyBarComplete name={named(t('mechanic.taskDetail.header.complete'))} state={state} onComplete={handlers.onComplete} />
      )}
    </>
  )
}

type StickyBarCompleteProps = { name: string; state: TaskHeaderActionState; onComplete: () => void }

function StickyBarComplete({ name, state, onComplete }: StickyBarCompleteProps) {
  const { t } = useTranslation('workshop')
  if (!state.canComplete) return null

  const blockedReason = state.completeBlockedStaged
    ? t('mechanic.taskDetail.header.completeBlockedStaged')
    : t('mechanic.taskDetail.header.completeBlocked')
  const reason = state.completeBlocked ? blockedReason : null

  return (
    <div className="flex shrink-0 flex-col items-end">
      <Button
        onClick={onComplete}
        aria-label={name}
        disabled={state.completePending || state.completeBlocked}
        aria-describedby={disabledReasonDescribedBy('task-bar-complete-reason', reason)}
        className="min-h-11 gap-2"
      >
        <CheckCircle className="h-4 w-4" aria-hidden="true" />
        {t('mechanic.taskDetail.header.complete')}
      </Button>
      <DisabledReason id="task-bar-complete-reason" reason={reason} />
    </div>
  )
}
