import { useEffect, useState } from 'react'
import type { MechanicTaskDetail } from '@/api/mechanic'
import { liveLaborMinutes } from '../labor-time'

const TICK_MS = 30_000

/** Booked minutes of the task; counts up while an own labor entry is open. */
export function useLiveLaborMinutes(task: MechanicTaskDetail) {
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

  return { running, minutes: liveLaborMinutes(task.laborMinutesTotal, running, fetchedAt, now) }
}
