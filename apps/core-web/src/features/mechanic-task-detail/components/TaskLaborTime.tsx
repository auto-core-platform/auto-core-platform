import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { MechanicTaskDetail } from '@/api/mechanic'
import { focusFindingNotes } from '../focus-finding'
import {
  formatClockTime,
  formatLaborHours,
  isLaborMinutesDisplay,
  isLaborOverrun,
  liveLaborMinutes,
  plannedLaborHours,
} from '../labor-time'

const TICK_MS = 30_000

export function TaskLaborTime({ task, isDone }: { task: MechanicTaskDetail; isDone: boolean }) {
  const { t, i18n } = useTranslation('workshop')
  const running = task.hasOpenLaborEntry && Boolean(task.laborStartedAt)
  const [fetchedAt, setFetchedAt] = useState(() => Date.now())
  const [now, setNow] = useState(fetchedAt)

  useEffect(() => {
    const at = Date.now()
    setFetchedAt(at)
    setNow(at)
  }, [task.laborMinutesTotal, task.laborStartedAt, task.updatedAt])

  useEffect(() => {
    if (!running) return undefined
    const id = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(id)
  }, [running])

  const plannedHours = plannedLaborHours(task.lineItems)
  const minutes = liveLaborMinutes(task.laborMinutesTotal, running, fetchedAt, now)
  if (!running && minutes === 0) return null

  const inMinutes = isLaborMinutesDisplay(minutes)
  const actual = inMinutes ? String(minutes) : formatLaborHours(minutes / 60, i18n.language)
  const totalKey = inMinutes
    ? plannedHours > 0
      ? ('mechanic.taskDetail.header.labor.totalMinOf' as const)
      : ('mechanic.taskDetail.header.labor.totalMin' as const)
    : plannedHours > 0
      ? ('mechanic.taskDetail.header.labor.totalOf' as const)
      : ('mechanic.taskDetail.header.labor.total' as const)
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
