import { useEffect, useState } from 'react'
import type { TFunction } from 'i18next'

import type { AttendanceDaySummary as AttendanceDaySummaryData } from '@/api/hr'
import { Button } from '@/components/ui/button'
import { formatTimeInZone } from '@/lib/format'

const TICK_MS = 30_000

/** Minutes as `h:mm h` (e.g. 550 -> `9:10 h`). */
export function formatDayMinutes(minutes: number): string {
  const safe = Math.max(0, Math.floor(minutes))
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')} h`
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return undefined
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(timer)
  }, [active])
  return now
}

function SummaryTile({ label, minutes, testId }: { label: string; minutes: number; testId: string }) {
  return (
    <div className='rounded-md border bg-background px-2 py-2 sm:px-3' data-testid={testId}>
      <dt className='text-xs text-muted-foreground'>{label}</dt>
      <dd className='font-mono text-base font-semibold tabular-nums sm:text-lg'>{formatDayMinutes(minutes)}</dd>
    </div>
  )
}

type AttendanceDaySummaryProps = {
  summary: AttendanceDaySummaryData | undefined
  timezone: string
  t: TFunction<'hr'>
  /** Set where the viewer may add entries: the missing-break hint then leads to the break dialog (AUT-3006). */
  onAddBreak?: () => void
}

export function AttendanceDaySummary({ summary, timezone, t, onAddBreak }: AttendanceDaySummaryProps) {
  const runningSince = summary?.runningSince ?? null
  const now = useNow(runningSince !== null)

  if (!summary) return null

  const runningMinutes = runningSince
    ? Math.max(0, Math.floor((now - new Date(runningSince).getTime()) / 60000))
    : 0

  return (
    <div className='space-y-2' data-testid='attendance-day-summary' role='group' aria-label={t('clock.summary.title')}>
      <dl className='grid grid-cols-3 gap-2'>
        <SummaryTile label={t('clock.summary.work')} minutes={summary.workMinutes} testId='summary-work' />
        <SummaryTile label={t('clock.summary.pause')} minutes={summary.pauseMinutes} testId='summary-pause' />
        <SummaryTile label={t('clock.summary.doctor')} minutes={summary.doctorMinutes} testId='summary-doctor' />
      </dl>
      {runningSince ? (
        <p className='text-sm font-medium' data-testid='summary-running'>
          {t('clock.summary.running', {
            time: formatTimeInZone(runningSince, timezone) ?? '—',
            duration: formatDayMinutes(runningMinutes),
          })}
        </p>
      ) : null}
      {summary.leaveConflict ? (
        <p className='text-sm font-medium text-destructive' role='status' data-testid='summary-leave-conflict'>
          {t('clock.summary.leaveConflict')}
        </p>
      ) : null}
      {summary.breakMissing ? (
        <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
          <p className='text-sm font-medium text-destructive' role='status' data-testid='summary-break-missing'>
            {t('clock.summary.breakMissing', { pause: formatDayMinutes(summary.pauseMinutes).replace(' h', '') })}
          </p>
          {onAddBreak ? (
            <Button type='button' variant='outline' size='sm' className='min-h-11' data-testid='summary-add-break' onClick={onAddBreak}>
              {t('clock.summary.addBreak')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
