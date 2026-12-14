import type { AttendanceEvent } from '@/api/hr'

/**
 * The entry that goes with `event` when a whole pair is cancelled (same rule as the API, AUT-2399): Gehen takes its
 * Kommen, Pause/Arzt takes the Kommen that ends it, a Kommen takes the Pause/Arzt before it or else its Gehen.
 */
export function findPartnerEvent(events: readonly AttendanceEvent[], event: AttendanceEvent): AttendanceEvent | null {
  const day = events
    .filter((e) => !e.voided && e.employeeId === event.employeeId)
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.createdAt.localeCompare(b.createdAt))
  const i = day.findIndex((e) => e.id === event.id)
  if (i < 0) return null
  const prev = day[i - 1]
  const next = day[i + 1]
  if (event.type === 'CLOCK_OUT') return prev?.type === 'CLOCK_IN' ? prev : null
  if (event.type === 'PAUSE' || event.type === 'DOCTOR') return next?.type === 'CLOCK_IN' ? next : null
  if (prev && (prev.type === 'PAUSE' || prev.type === 'DOCTOR')) return prev
  return next?.type === 'CLOCK_OUT' ? next : null
}
