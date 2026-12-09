import { daysUntil, viennaToday } from '@/lib/remaining-days'

export type CampaignDueState = { kind: 'overdue' | 'today' | 'upcoming'; days: number }

/** Remaining time to a due date in whole calendar days; "today" is the Europe/Vienna day, not UTC. */
export function getCampaignDueState(dueDate: string | null | undefined, now: Date = new Date()): CampaignDueState | null {
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}/.test(dueDate)) return null
  const diff = daysUntil(dueDate, viennaToday(now))
  if (diff < 0) return { kind: 'overdue', days: -diff }
  return { kind: diff === 0 ? 'today' : 'upcoming', days: diff }
}
