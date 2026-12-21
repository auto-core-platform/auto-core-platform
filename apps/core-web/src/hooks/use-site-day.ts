import { useEffect, useState } from 'react'
import { viennaToday } from '@/lib/remaining-days'

/** The current site day (`YYYY-MM-DD`, Europe/Vienna). It updates at midnight and when the tab is shown again. */
export function useSiteDay(): string {
  const [day, setDay] = useState(() => viennaToday())

  useEffect(() => {
    const sync = () => setDay(viennaToday())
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
  }, [])

  return day
}
