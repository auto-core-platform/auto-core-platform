import { useEffect, useState } from 'react'
import { laborStandardHours } from '@/components/workshop/labor-resolution'
import type { WorkshopTask } from '@/api/types'

const TICK_MS = 30_000
const HOUR_MS = 3_600_000

export const HOURS_FORMAT = { minimumFractionDigits: 2, maximumFractionDigits: 2 }

type ClockedTask = Pick<WorkshopTask, 'trackedHours' | 'runningStartedAt'>

const round = (hours: number) => Math.round(hours * 100) / 100

export function isClockRunning(task: ClockedTask): boolean {
  return (task.runningStartedAt?.length ?? 0) > 0
}

/** AUT-4060: clocked time of a task up to `now`; running entries count and are never billed by themselves. */
export function clockedHours(task: ClockedTask, now: number): number {
  const running = (task.runningStartedAt ?? []).reduce((sum, start) => sum + Math.max(0, now - new Date(start).getTime()), 0)
  return round((task.trackedHours ?? 0) + running / HOUR_MS)
}

type HoursTask = ClockedTask & Pick<WorkshopTask, 'lineItems'>

export const laborLinesOf = (task: Pick<WorkshopTask, 'lineItems'>) => (task.lineItems ?? []).filter((line) => line.type === 'LABOR')

/** Billed hours: the quantity of the labor lines; a fixed price bills the hours it stands for. */
export function billedHours(task: Pick<WorkshopTask, 'lineItems'>): number {
  return round(laborLinesOf(task).reduce((sum, line) => sum + (line.isFixedPrice ? (laborStandardHours(line) ?? 0) : line.qty), 0))
}

export function plannedHours(task: Pick<WorkshopTask, 'lineItems'>): number {
  return round(laborLinesOf(task).reduce((sum, line) => sum + (laborStandardHours(line) ?? 0), 0))
}

/** "Ist" of a task as shown: hours entered by hand win (AUT-2468), else the clocked time up to now. */
export function actualHoursNow(task: HoursTask, now: number): number {
  const manual = laborLinesOf(task).filter((line) => line.actualHours != null)
  return manual.length > 0 ? manual.reduce((sum, line) => sum + (line.actualHours ?? 0), 0) : clockedHours(task, now)
}

/** The current time, ticking while `active` so a running entry keeps counting. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return undefined
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(timer)
  }, [active])
  return now
}
