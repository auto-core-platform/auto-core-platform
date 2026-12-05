/** The public booking page lives under this path (ADR-0041 §3). */
export const PUBLIC_BOOKING_PATH_PREFIX = '/book/'

/** Whether a path is the public booking page. Prefix only, in any letter case; the slug keeps its case. */
export function isPublicBookingPath(pathname: string): boolean {
  return pathname.toLowerCase().startsWith(PUBLIC_BOOKING_PATH_PREFIX)
}

/** The slug is the path segment after /book/. Anything after it is ignored. */
export function readBookingSlug(pathname: string): string {
  const raw = pathname.slice(PUBLIC_BOOKING_PATH_PREFIX.length).split('/')[0] ?? ''
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}
