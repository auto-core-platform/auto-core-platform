import { fromLocal, splitLocal } from '@/lib/site-local-time'

/** A promised pickup that was moved along with the appointment (AUT-4146). */
export type PickupChange = { previous: string; adopted: string }

/**
 * The pickup to offer when the promise lies before the new end of the appointment: the end's day at the old
 * time of day, or the end itself when that would still be too early. Null when the promise still holds.
 */
export function suggestedPickup(promisedIso: string, endIso: string, timeZone: string): string | null {
  const end = Date.parse(endIso)
  if (!(Date.parse(promisedIso) < end)) return null
  const [endDay] = splitLocal(endIso, timeZone)
  const [, promisedTime] = splitLocal(promisedIso, timeZone)
  const sameTime = fromLocal(endDay, promisedTime, timeZone)
  return Date.parse(sameTime) >= end ? sameTime : new Date(end).toISOString()
}

/** The PATCH fields that take an adopted pickup back together with the move. */
export function pickupUndoPayload(change: PickupChange | undefined) {
  return change ? { pickupPromisedAt: change.previous, expectedPickupPromisedAt: change.adopted } : {}
}
