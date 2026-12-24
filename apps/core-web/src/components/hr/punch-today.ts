import type { HrClockResponse } from '@/api/hr'

/** Start of the running shift: the first Kommen today after the last Gehen; `null` while clocked out. */
export function shiftStart(clock: Pick<HrClockResponse, 'state' | 'todayEvents' | 'summary'>): string | null {
  if (clock.state === 'CLOCKED_OUT') return null
  const events = clock.todayEvents
  const lastOut = events.map((event) => event.type).lastIndexOf('CLOCK_OUT')
  const first = events.slice(lastOut + 1).find((event) => event.type === 'CLOCK_IN')
  // A shift over midnight has no Kommen among today's events.
  return first?.occurredAt ?? clock.summary.runningSince ?? null
}
