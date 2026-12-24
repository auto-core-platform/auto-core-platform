import { useEffect, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'

import type { AttendanceDaySummary as AttendanceDaySummaryData } from '@/api/hr'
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

export function SummaryTile({ label, minutes, testId }: { label: string; minutes: number; testId: string }) {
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
  /**
   * Set once the working time limits cover the day (AUT-3010): they show the break with actual and limit
   * themselves, and `true` means they raise a break hint. Unset: the server's fixed rule and its own line.
   */
  configuredBreakHint?: boolean
  /**
   * Shown next to the missing-break hint (AUT-3006). A slot, not an import: the phone punch sheet loads this
   * module at startup, so the action registry behind the button must stay with the page that passes it.
   */
  breakAction?: ReactNode
}

export function AttendanceDaySummary({ summary, timezone, t, configuredBreakHint, breakAction }: AttendanceDaySummaryProps) {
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
      {configuredBreakHint ?? summary.breakMissing ? (
        <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
          {configuredBreakHint === undefined ? (
            <p className='text-sm font-medium text-destructive' role='status' data-testid='summary-break-missing'>
              {t('clock.summary.breakMissing', { pause: formatDayMinutes(summary.pauseMinutes).replace(' h', ''), limit: '0:30' })}
            </p>
          ) : null}
          {breakAction}
        </div>
      ) : null}
    </div>
  )
}
