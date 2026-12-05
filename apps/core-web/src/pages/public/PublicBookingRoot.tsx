import { readBookingSlug } from '@/lib/public-booking-path'
import { PublicBookingPage } from './PublicBookingPage'

/**
 * Entry for /book/:slug. main.tsx renders this instead of the app root, so none of AuthProvider, the router, the
 * app shell, Cmd+K or the auth bootstrap run for a customer who only holds the link. Cmd+K parity does not apply
 * to this public page (ADR-0041 §3).
 */
export function PublicBookingRoot() {
  return <PublicBookingPage slug={readBookingSlug(window.location.pathname)} />
}
