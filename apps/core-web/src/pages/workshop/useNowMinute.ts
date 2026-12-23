import { useEffect, useState } from 'react'

/** The current time, re-read every minute so card times stay true on an open board. */
export function useNowMinute(): number {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  return nowMs
}
