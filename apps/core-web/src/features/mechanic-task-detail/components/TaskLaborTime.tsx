import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { MechanicTaskDetail } from '@/api/mechanic'
import { focusFindingNotes } from '../focus-finding'
import { useLiveLaborMinutes } from '../hooks/useLiveLaborMinutes'
import {
  formatClockTime,
  formatLaborActual,
  formatLaborHours,
  isLaborMinutesDisplay,
  laborTotalKey,
  isLaborOverrun,
  plannedLaborHours,
} from '../labor-time'

export function TaskLaborTime({ task, isDone }: { task: MechanicTaskDetail; isDone: boolean }) {
  const { t, i18n } = useTranslation('workshop')
  const { running, minutes } = useLiveLaborMinutes(task)

  const plannedHours = plannedLaborHours(task.lineItems)
  if (!running && minutes === 0) return null

  const actual = formatLaborActual(minutes, i18n.language)
  const totalKey = laborTotalKey(isLaborMinutesDisplay(minutes), plannedHours > 0)
  const parts = [
    running && task.laborStartedAt
      ? t('mechanic.taskDetail.header.labor.runningSince', {
          time: formatClockTime(task.laborStartedAt),
        })
      : null,
    t(totalKey, {
      actual,
      planned: formatLaborHours(plannedHours, i18n.language),
    }),
  ].filter(Boolean)
  const overrun = !isDone && isLaborOverrun(minutes, plannedHours)

  return (
    <div
      data-testid="task-labor-time"
      className={
        overrun
          ? 'rounded-md border border-warning text-foreground px-3 py-2 text-sm'
          : 'text-sm text-muted-foreground'
      }
    >
      <p aria-live="off">{parts.join(' · ')}</p>
      {overrun ? (
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-medium">{t('mechanic.taskDetail.header.labor.overrun')}</span>
          <Button type="button" variant="outline" className="min-h-11" onClick={focusFindingNotes}>
            {t('mechanic.taskDetail.header.labor.overrunAction')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
