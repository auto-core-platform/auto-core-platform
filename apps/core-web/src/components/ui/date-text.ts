import { format } from 'date-fns'

/** Two-digit years up to this many years ahead are read as 20xx, later ones as 19xx (old dates such as a first registration). */
const FUTURE_YEARS = 20

// Day and month with an optional year of two or four digits: "1.12.", "1.12.26", "01.12.2026".
const SHORT_DATE = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2}|\d{4})?)?$/

function fullYear(year: string | undefined, today: Date): string {
  if (!year) return format(today, 'yyyy')
  if (year.length === 4) return year
  const isAhead = 2000 + Number(year) > today.getFullYear() + FUTURE_YEARS
  return `${isAhead ? 19 : 20}${year}`
}

/** Fills up a short date to `TT.MM.JJJJ` when the field is left; other text comes back unchanged. */
export function completeDateText(text: string, today: Date = new Date()): string {
  const match = SHORT_DATE.exec(text)
  if (!match) return text
  const [, day, month, year] = match
  return `${day.padStart(2, '0')}.${month.padStart(2, '0')}.${fullYear(year, today)}`
}
