function startOfLocalDay(now: Date, dayOffset: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset)
}

/** Stored links carry `today` / `tomorrow` instead of a date, so a saved dashboard widget stays current. They become the ISO instant of that local midnight; every other value is returned unchanged. */
export function resolveRelativeDay(value: string, now: Date = new Date()): string {
  if (value === 'today') return startOfLocalDay(now, 0).toISOString()
  if (value === 'tomorrow') return startOfLocalDay(now, 1).toISOString()
  return value
}
