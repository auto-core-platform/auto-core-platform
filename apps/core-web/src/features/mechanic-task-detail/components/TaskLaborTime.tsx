import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { MechanicTaskDetail } from '@/api/mechanic'
import { FINDING_NOTES_ID } from '../constants'
import {
  formatClockTime,
  formatLaborHours,
  isLaborOverrun,
  liveLaborMinutes,
  plannedLaborHours,
} from '../labor-time'

const TICK_MS = 30_000

function goToFinding() {
  const el = document.getElementById(FINDING_NOTES_ID)
  if (!el) return
  el.scrollIntoView({ block: 'center' })
  el.focus()
}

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

  const actual = formatLaborHours(minutes / 60, i18n.language)
  const parts = [
    running && task.laborStartedAt
      ? t('mechanic.taskDetail.header.labor.runningSince', {
          time: formatClockTime(task.laborStartedAt),
        })
      : null,
    plannedHours > 0
      ? t('mechanic.taskDetail.header.labor.totalOf', {
          actual,
          planned: formatLaborHours(plannedHours, i18n.language),
        })
      : t('mechanic.taskDetail.header.labor.total', { actual }),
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
          <Button type="button" variant="outline" className="min-h-11" onClick={goToFinding}>
            {t('mechanic.taskDetail.header.labor.overrunAction')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
