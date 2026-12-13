import { addMonths, format, parseISO, subYears } from 'date-fns'

const ISO_FORMAT = 'yyyy-MM-dd'

export type EffectiveDateBounds = { min: string; max: string }

/** Allowed Stichtag range for a day (`yyyy-MM-dd`): one year back to three months ahead, like the API. */
export function effectiveDateBounds(today: string): EffectiveDateBounds {
  const day = parseISO(today)
  return { min: format(subYears(day, 1), ISO_FORMAT), max: format(addMonths(day, 3), ISO_FORMAT) }
}

export function isEffectiveDateOutOfRange(value: string, bounds: EffectiveDateBounds): boolean {
  return value !== '' && (value < bounds.min || value > bounds.max)
}

/** 31 December of the year of `today`, as `yyyy-MM-dd`. */
export function endOfYear(today: string): string {
  return `${today.slice(0, 4)}-12-31`
}

/** `yyyy-MM-dd` as `TT.MM.JJJJ`, the format of the date field. */
export function displayIsoDate(iso: string): string {
  return iso.split('-').reverse().join('.')
}

/** The allowed range the API names in its out-of-range error; null when the body does not carry it. */
export function boundsFromErrorBody(body: unknown): EffectiveDateBounds | null {
  if (typeof body !== 'object' || body === null) return null
  const { minDate, maxDate } = body as { minDate?: unknown; maxDate?: unknown }
  return typeof minDate === 'string' && typeof maxDate === 'string' ? { min: minDate, max: maxDate } : null
}
