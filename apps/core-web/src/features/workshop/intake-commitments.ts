import { addLocalDays, formatLocalDateInZone, formatTimeInZone, zonedWallClockToUtc } from '@/lib/format'

/** Default pickup hour offered by the quick picks. */
export const DEFAULT_PICKUP_TIME = '17:00'

/** `YYYY-MM-DDTHH:mm` (datetime-local value) of an instant on the wall clock of the zone. */
export function toLocalDateTimeValue(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return ''
  const time = formatTimeInZone(iso, timeZone)
  if (!time) return ''
  return `${formatLocalDateInZone(new Date(iso), timeZone)}T${time}`
}

/** Instant (ISO) for a datetime-local value read on the wall clock of the zone; null when empty or invalid. */
export function fromLocalDateTimeValue(value: string, timeZone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  if (!match) return null
  const [, year, month, day, hour, minute] = match.map(Number)
  return zonedWallClockToUtc(timeZone, year, month, day, hour, minute).toISOString()
}

/** Quick picks for the promised pickup: today and tomorrow at the default hour. */
export function pickupQuickValues(now: Date, timeZone: string): { today: string; tomorrow: string } {
  const today = formatLocalDateInZone(now, timeZone)
  return {
    today: `${today}T${DEFAULT_PICKUP_TIME}`,
    tomorrow: `${addLocalDays(today, 1)}T${DEFAULT_PICKUP_TIME}`,
  }
}

/** Euro text ("200", "200,50") to cents; null for empty, NaN for invalid. */
export function eurosToCents(text: string): number | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  if (!/^\d{1,6}([.,]\d{1,2})?$/.test(trimmed)) return Number.NaN
  return Math.round(Number(trimmed.replace(',', '.')) * 100)
}

/** Default length of an appointment that only has a start; the API stores start and end as a pair. */
export const DEFAULT_APPOINTMENT_MINUTES = 60

/** Appointment window: ends at the promised pickup when that is after the start, else after the default length. */
export function appointmentWindow(
  startIso: string,
  pickupIso: string | null,
): { scheduledStartAt: string; scheduledEndAt: string } {
  const start = new Date(startIso)
  const pickup = pickupIso ? new Date(pickupIso) : null
  const end = pickup && pickup > start ? pickup : new Date(start.getTime() + DEFAULT_APPOINTMENT_MINUTES * 60_000)
  return { scheduledStartAt: start.toISOString(), scheduledEndAt: end.toISOString() }
}

/** Payload fields of the intake commitments; empty inputs are left out. */
export function buildCommitmentPayload(input: {
  pickupIso: string | null
  appointmentIso: string | null
  phone: string
  cents: number | null
}) {
  const { pickupIso, appointmentIso, phone, cents } = input
  return {
    ...(appointmentIso ? appointmentWindow(appointmentIso, pickupIso) : {}),
    ...(pickupIso ? { pickupPromisedAt: pickupIso } : {}),
    ...(phone.trim() ? { callbackPhone: phone.trim() } : {}),
    ...(cents !== null ? { approvalLimitCents: cents } : {}),
  }
}

/** The phone being typed for a new customer on the new-vehicle tab; the callback number follows it (AUT-3928). */
export function newCustomerCallbackDefault(tab: string, customerMode: string, typedPhone: string): string {
  return tab === 'new-vehicle' && customerMode === 'new' ? typedPhone : ''
}
