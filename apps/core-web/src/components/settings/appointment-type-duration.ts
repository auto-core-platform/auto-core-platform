export const MIN_DURATION_MINUTES = 1
export const MAX_DURATION_MINUTES = 600

export function isDurationValid(raw: string): boolean {
  if (!/^\d+$/.test(raw.trim())) return false
  const value = Number(raw)
  return value >= MIN_DURATION_MINUTES && value <= MAX_DURATION_MINUTES
}

/** Duration customers see: rounded up to the site's slot grid (same rule as the public slot API). */
export function customerDurationMinutes(minutes: number, slotMinutes: number | null | undefined): number {
  if (!slotMinutes || slotMinutes < 1) return minutes
  return Math.ceil(minutes / slotMinutes) * slotMinutes
}
