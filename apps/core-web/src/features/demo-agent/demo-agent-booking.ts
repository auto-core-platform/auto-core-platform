/** Fixed booking code the API accepts while ONLINE_BOOKING_DEMO_OTP_ENABLED is on (never in production). */
export const DEMO_OTP_CODE = '000000'

/**
 * Public booking URL for the QR code. Phones cannot reach localhost, so VITE_DEMO_PUBLIC_ORIGIN can point at
 * the presenter's LAN address (e.g. http://192.168.1.20:5173); otherwise the current origin is used.
 */
export function demoBookingUrl(slug: string, configuredOrigin = import.meta.env.VITE_DEMO_PUBLIC_ORIGIN): string {
  const origin = (configuredOrigin?.trim() || window.location.origin).replace(/\/+$/, '')
  return `${origin}/book/${encodeURIComponent(slug)}`
}
