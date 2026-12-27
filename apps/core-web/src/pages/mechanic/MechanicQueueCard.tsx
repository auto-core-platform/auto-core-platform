import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useEffect } from 'react'
import { StickyNote } from 'lucide-react'
import { formatTimeInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { formatQueueReadyBy, formatQueueSchedule, isQueueReadyByOverdue } from './mechanic-queue-schedule'
import {
  cancelIntentPrefetch,
  scheduleIntentPrefetch,
  startImmediateIntentPrefetch,
} from '@/lib/intent-prefetch'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { StatusBadge } from '@/components/status/StatusBadge'
import { OrderPriorityBadge } from '@/components/workshop/OrderPriorityBadge'
import { Card } from '@/components/ui/card'
import { useStartTask, type MechanicQueueItem } from '@/api/mechanic'
import { getMechanicQueuePartsReadiness } from './mechanic-queue-view'
import { lastPauseReason } from '@/features/mechanic-task-detail/last-pause'

interface MechanicQueueCardProps {
  item: MechanicQueueItem
  onPrefetch?: () => void
  timeZone?: string
}

function formatVehicle(item: MechanicQueueItem) {
  return formatVehicleLabel(item.vehicle)
}

function MechanicQueueRunBadge({ item, timeZone }: { item: MechanicQueueItem; timeZone?: string }) {
  const { t } = useTranslation('workshop')
  if (item.hasOpenLaborEntry) {
    const time = formatTimeInZone(item.laborStartedAt ?? null, timeZone ?? DEFAULT_TIME_ZONE)
    return (
      <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
        {time ? t('mechanic.queue.runningSince', { time }) : t('mechanic.queue.runningSection')}
      </span>
    )
  }
  if (item.taskStatus !== 'IN_PROGRESS') return null
  return (
    <span className="rounded-full border px-2 py-0.5 text-xs font-medium text-muted-foreground">
      {t('mechanic.queue.interrupted')}
    </span>
  )
}

/** AUT-3207: the office left a note for the workshop; the text is on the task. */
function WorkshopNoteMark({ item }: { item: MechanicQueueItem }) {
  const { t } = useTranslation('workshop')
  if (!item.hasWorkshopNote) return null
  return (
    <span role="img" aria-label={t('mechanic.queue.workshopNote')} title={t('mechanic.queue.workshopNote')}>
      <StickyNote className="h-4 w-4 text-warning" aria-hidden="true" />
    </span>
  )
}

function FindingAnswerBadge({ item }: { item: MechanicQueueItem }) {
  const { t } = useTranslation('workshop')
  if (!item.findingAnswered) return null
  return (
    <span className="rounded-full border border-primary px-2 py-0.5 text-xs font-semibold text-primary">
      {t('mechanic.queue.findingAnswered')}
    </span>
  )
}

function PartsIndicator({ item }: { item: MechanicQueueItem }) {
  const { t } = useTranslation('workshop')
  const readiness = getMechanicQueuePartsReadiness(item)
  if (readiness.kind === 'ready') {
    return (
      <span className="text-sm font-medium text-success">
        {readiness.toteCode
          ? t('mechanic.queue.parts.readyIn', { code: readiness.toteCode })
          : t('mechanic.queue.parts.ready')}
      </span>
    )
  }
  if (readiness.kind === 'open') {
    return (
      <span className="text-sm font-medium text-warning">
        {t('mechanic.queue.parts.open', { count: readiness.count })}
      </span>
    )
  }
  return <span className="text-sm text-muted-foreground">{t('mechanic.queue.parts.none')}</span>
}

function PauseReasonLine({ item }: { item: MechanicQueueItem }) {
  const { t } = useTranslation('workshop')
  if (!item.lastPause || item.hasOpenLaborEntry) return null
  const reason = lastPauseReason(item.lastPause, t)
  if (!reason) return null
  return (
    <p className="truncate text-sm font-medium text-foreground" data-testid="mechanic-queue-card-pause-reason">
      {reason}
    </p>
  )
}

/** AUT-2319: one-tap resume for a paused task, e.g. after "Kommen". Never triggered automatically. */
function MechanicQueueResume({ item }: { item: MechanicQueueItem }) {
  const { t } = useTranslation('workshop')
  const { mutate, isPending } = useStartTask()
  if (item.taskStatus !== 'PAUSED') return null
  return (
    <Button
      type="button"
      className="mt-2 min-h-11"
      disabled={isPending}
      onClick={() =>
        mutate(
          { taskId: item.taskId },
          { onError: (error) => toast.error(getErrorMessage(error, t('mechanic.queue.resumeFailed'))) },
        )
      }
    >
      {t('mechanic.queue.resume')}
    </Button>
  )
}

export function MechanicQueueCard({ item, onPrefetch, timeZone }: MechanicQueueCardProps) {
  const { t } = useTranslation('workshop')
  const hoverIntentKey = `mechanic-task-hover:${item.taskId}`
  const focusIntentKey = `mechanic-task-focus:${item.taskId}`

  const scheduleLabel = formatQueueSchedule(item, t)
  const readyByLabel = formatQueueReadyBy(item, t)

  useEffect(() => {
    return () => {
      cancelIntentPrefetch(hoverIntentKey)
      cancelIntentPrefetch(focusIntentKey)
    }
  }, [focusIntentKey, hoverIntentKey])

  const isRunning = item.hasOpenLaborEntry

  return (
    <div>
    <Link
      to={`/mechanic/tasks/${item.taskId}`}
      className="block min-h-11 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      onPointerEnter={(event) => {
        if (event.pointerType === 'touch' || !onPrefetch) return
        scheduleIntentPrefetch(hoverIntentKey, onPrefetch)
      }}
      onPointerLeave={() => {
        cancelIntentPrefetch(hoverIntentKey)
      }}
      onPointerDown={(event) => {
        if (event.pointerType === 'touch' || !onPrefetch) return
        cancelIntentPrefetch(focusIntentKey)
        startImmediateIntentPrefetch(hoverIntentKey, onPrefetch)
      }}
      onFocus={() => {
        if (!onPrefetch) return
        scheduleIntentPrefetch(focusIntentKey, onPrefetch)
      }}
      onBlur={() => {
        cancelIntentPrefetch(focusIntentKey)
      }}
    >
      <Card
        className={`min-h-[72px] p-4 transition-colors hover:bg-muted/50 ${
          isRunning ? 'border-primary bg-primary/5' : ''
        }`}
        data-running={isRunning ? 'true' : undefined}
      >
        {/* AUT-3192: up to 1024px the dates sit below, so the title gets the whole card width. */}
        <div className="flex flex-col gap-3 min-[1025px]:flex-row min-[1025px]:items-center min-[1025px]:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex min-w-0 items-baseline gap-2" data-testid="mechanic-queue-card-title-row">
              {item.sequence > 0 ? (
                <span className="shrink-0 font-mono text-sm font-semibold text-muted-foreground">
                  {t('mechanic.queue.taskSequence', { sequence: item.sequence })}
                </span>
              ) : null}
              <h2 className="min-w-0 truncate font-semibold text-foreground md:max-[1024px]:line-clamp-2 md:max-[1024px]:whitespace-normal md:max-[1024px]:break-words">{item.taskTitle}</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <OrderPriorityBadge priority={item.priority} />
              <StatusBadge status={item.taskStatus} />
              <MechanicQueueRunBadge item={item} timeZone={timeZone} />
              <WorkshopNoteMark item={item} />
              <FindingAnswerBadge item={item} />
            </div>
            <PauseReasonLine item={item} />
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
              {item.siteName ? (
                <span className="break-words font-medium text-foreground">
                  {t('mechanic.siteName', { name: item.siteName })}
                </span>
              ) : null}
              <span className="whitespace-nowrap">{item.orderNumber}</span>
              <span className="whitespace-nowrap">{item.vehicle.plate ?? t('mechanic.queue.noPlate')}</span>
              <span>{formatVehicle(item)}</span>
              <PartsIndicator item={item} />
            </div>
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground min-[1025px]:shrink-0 min-[1025px]:justify-end">
            {item.bay ? <span>{t('mechanic.queue.bay', { name: item.bay.name })}</span> : null}
            {scheduleLabel ? <span className="font-medium text-foreground">{scheduleLabel}</span> : null}
            {readyByLabel ? (
              <span className={isQueueReadyByOverdue(item) ? 'font-medium text-destructive' : undefined}>{readyByLabel}</span>
            ) : null}
          </div>
        </div>
      </Card>
    </Link>
    <MechanicQueueResume item={item} />
    </div>
  )
}
