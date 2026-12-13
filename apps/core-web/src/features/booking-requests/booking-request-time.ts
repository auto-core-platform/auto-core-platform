import { useEffect, useState } from 'react'

import type { BookingRequestItem } from '@/api/online-booking'

/** A hold that ends within this window is shown in red on its card (AUT-1893). */
export const BOOKING_REQUEST_CARD_URGENT_MS = 4 * 60 * 60 * 1000

type Hold = Pick<BookingRequestItem, 'holdExpiresAt'>

function expiresAt(request: Hold): number {
  return new Date(request.holdExpiresAt).getTime()
}

export function isBookingRequestHoldExpired(request: Hold, now: number): boolean {
  return expiresAt(request) <= now
}

/** Milliseconds left on the hold, 0 once it has run out. */
export function bookingRequestHoldRemainingMs(request: Hold, now: number): number {
  return Math.max(0, expiresAt(request) - now)
}

export function isBookingRequestHoldUrgent(request: Hold, now: number): boolean {
  const left = bookingRequestHoldRemainingMs(request, now)
  return left > 0 && left < BOOKING_REQUEST_CARD_URGENT_MS
}

/** "2 h 5 min", "35 min": rounded up to the minute, so a hold never reads "0 min" while it is still open. */
export function formatHoldRemaining(ms: number): string {
  const total = Math.max(1, Math.ceil(ms / 60_000))
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  if (hours === 0) return `${minutes} min`
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`
}

/** Open holds first, soonest expiry first; lapsed ones go last. */
export function sortByHoldExpiry<T extends Hold>(requests: readonly T[], now: number): T[] {
  const rank = (request: T) => (isBookingRequestHoldExpired(request, now) ? 1 : 0)
  return [...requests].sort((a, b) => rank(a) - rank(b) || expiresAt(a) - expiresAt(b))
}

/** The current time, refreshed every 30 s, so remaining times and expired cards stay true on an open page. */
export function useNowTick(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs])
  return now
}
