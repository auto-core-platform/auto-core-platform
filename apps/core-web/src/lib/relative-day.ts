/** Stored links carry `today` / `tomorrow` instead of a date, so a saved dashboard widget stays current. */
export function resolveRelativeDay(value: string, now: Date = new Date()): string {
  const offset = value === 'today' ? 0 : value === 'tomorrow' ? 1 : -1
  return offset < 0 ? value : new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).toISOString()
}
