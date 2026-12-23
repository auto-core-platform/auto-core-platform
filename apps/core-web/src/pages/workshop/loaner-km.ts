import { formatOdometer, parseOdometer } from '@/features/tyre-storage/odometer-input'

/** Whole km of the typed text ("125.000", "125 000", "125000"); null when empty or unreadable. */
export function parseLoanerKm(raw: string): number | null {
  return parseOdometer(raw).value ?? null
}

/** The text with a thousands dot; unreadable text stays as typed so the field error can point at it. */
export function formatLoanerKm(raw: string): string {
  const km = parseLoanerKm(raw)
  return km === null ? raw : formatOdometer(String(km))
}
