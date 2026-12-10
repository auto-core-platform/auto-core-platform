/** A hold that ends within this window counts as "expires soon" (red counter in the menu). */
export const BOOKING_REQUEST_EXPIRING_SOON_MS = 2 * 60 * 60 * 1000

export function isBookingRequestExpiringSoon(nextExpiresAt: string | null | undefined, now: number = Date.now()): boolean {
  if (!nextExpiresAt) return false
  const expiresAt = new Date(nextExpiresAt).getTime()
  return Number.isFinite(expiresAt) && expiresAt - now <= BOOKING_REQUEST_EXPIRING_SOON_MS
}
