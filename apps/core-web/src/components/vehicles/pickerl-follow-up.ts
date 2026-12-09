import { viennaToday } from '@/lib/remaining-days'

const DAY_MS = 86_400_000

/** Vienna calendar day `days` after today (`YYYY-MM-DD`); follow-ups are Vienna calendar dates (AUT-1813). */
export function followUpInDays(days: number, now: Date = new Date()): string {
  const [year, month, day] = viennaToday(now).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day) + days * DAY_MS).toISOString().slice(0, 10)
}

export const PICKERL_NOTE_MAX_LENGTH = 500
