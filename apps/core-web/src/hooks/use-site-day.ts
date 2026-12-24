import { useEffect, useState } from 'react'
import { viennaToday } from '@/lib/remaining-days'

const QUARTER_HOUR_MS = 15 * 60_000

/** The quarter hour an instant falls into. Every time zone starts its day on such a boundary. */
export function quarterHourOf(instant: number): number {
  return Math.floor(instant / QUARTER_HOUR_MS)
}

/** A value of the clock. It is read again every minute and when the tab is shown again. */
function useClock<T>(read: () => T): T {
  const [value, setValue] = useState(read)

  useEffect(() => {
    const sync = () => setValue(read())
    // A timer that slept in a background tab fires late, so the visibility and focus events cover that case too.
    const timer = setInterval(sync, 60_000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', sync)
    sync()
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', sync)
    }
  }, [read])

  return value
}

const readSiteDay = () => viennaToday()
const readQuarterHour = () => quarterHourOf(Date.now())

/** The current site day (`YYYY-MM-DD`, Europe/Vienna). It updates at midnight. */
export function useSiteDay(): string {
  return useClock(readSiteDay)
}

/** The current quarter hour, for reads whose day the API resolves in the time zone of the site (AUT-2872). */
export function useQuarterHour(): number {
  return useClock(readQuarterHour)
}
