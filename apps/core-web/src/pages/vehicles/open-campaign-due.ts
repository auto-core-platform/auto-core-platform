import { formatLocalDateInZone } from '@/lib/format'

const DAY_MS = 86_400_000
const TIME_ZONE = 'Europe/Vienna'

export type CampaignDueState = { kind: 'overdue' | 'today' | 'upcoming'; days: number }

function dayNumber(isoDate: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null
  return Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS
}

/** Remaining time to a due date in whole calendar days; "today" is the Europe/Vienna day, not UTC. */
export function getCampaignDueState(dueDate: string | null | undefined, now: Date = new Date()): CampaignDueState | null {
  const due = dayNumber(dueDate?.slice(0, 10) ?? '')
  const today = dayNumber(formatLocalDateInZone(now, TIME_ZONE))
  if (due === null || today === null) return null
  const diff = due - today
  if (diff < 0) return { kind: 'overdue', days: -diff }
  return { kind: diff === 0 ? 'today' : 'upcoming', days: diff }
}
