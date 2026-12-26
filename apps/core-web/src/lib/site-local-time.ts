import { formatIsoDateTimeInZone, zonedWallClockToUtc } from '@/lib/format'

/** `[yyyy-MM-dd, HH:mm]` of an ISO instant on the site clock; empty strings while unset. */
export function splitLocal(iso: string, timeZone: string): [string, string] {
  const formatted = iso ? formatIsoDateTimeInZone(iso, timeZone) : ''
  if (!formatted) return ['', '']
  const [date, time] = formatted.split(' ')
  return [date!, time!.slice(0, 5)]
}

export function fromLocal(date: string, time: string, timeZone: string): string {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  return zonedWallClockToUtc(timeZone, year!, month!, day!, hour!, minute!).toISOString()
}
