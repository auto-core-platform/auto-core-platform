import { useTranslation } from 'react-i18next'
import { CheckCircle, Pause, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import type { TaskHeaderActionHandlers, TaskHeaderActionState } from '../task-capabilities'

type TaskHeaderActionsProps = {
  state: TaskHeaderActionState
  handlers: TaskHeaderActionHandlers
}

export function TaskHeaderActions({ state, handlers }: TaskHeaderActionsProps) {
  const { t } = useTranslation('workshop')
  const {
    canStart,
    canPause,
    canComplete,
    isNotStarted,
    startPending,
    pausePending,
    completePending,
    completeBlocked,
    completeBlockedStaged,
  } = state
  const { onStart, onOpenPause, onComplete } = handlers
  const blockedStagedReason = t('mechanic.taskDetail.header.completeBlockedStaged')
  const blockedPendingReason = t('mechanic.taskDetail.header.completeBlocked')
  const completeBlockedReason = completeBlockedStaged ? blockedStagedReason : blockedPendingReason
  const completeReason = completeBlocked ? completeBlockedReason : null

  return (
    <div data-task-bar-anchor="" className="flex shrink-0 items-center gap-4 flex-wrap justify-start sm:justify-end sm:flex-nowrap">
      {canStart ? (
        <Button
          onClick={onStart}
          disabled={startPending}
          className="min-h-11 min-w-[96px] gap-2"
        >
          <Play className="h-4 w-4" />
          {isNotStarted ? t('mechanic.taskDetail.header.start') : t('mechanic.taskDetail.header.resume')}
        </Button>
      ) : null}
      {canPause ? (
        <Button
          variant="outline"
          onClick={onOpenPause}
          disabled={pausePending}
          className="min-h-11 gap-2"
        >
          <Pause className="h-4 w-4" />
          {t('mechanic.taskDetail.header.pause')}
        </Button>
      ) : null}
      {canComplete ? (
        <div className="flex flex-col gap-1">
          <Button
            variant="outline"
            onClick={onComplete}
            disabled={completePending || completeBlocked}
            aria-describedby={disabledReasonDescribedBy('task-complete-reason', completeReason)}
            className="min-h-11 gap-2 border-success/30 text-success hover:bg-success/10"
          >
            <CheckCircle className="h-4 w-4" />
            {t('mechanic.taskDetail.header.complete')}
          </Button>
          <DisabledReason id="task-complete-reason" reason={completeReason} />
        </div>
      ) : null}
    </div>
  )
}
