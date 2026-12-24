export type SkontoUrgency = 'expired' | 'today' | 'tomorrow' | 'running'

/** How close a Skonto deadline is; both values are `YYYY-MM-DD` calendar days. */
export function skontoUrgency(deadline: string, today: string): SkontoUrgency {
  const days = Math.round((Date.parse(deadline) - Date.parse(today)) / 86_400_000)
  if (days < 0) return 'expired'
  if (days === 0) return 'today'
  return days === 1 ? 'tomorrow' : 'running'
}
