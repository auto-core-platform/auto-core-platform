import { useRef, useState } from 'react'

/** Completes once, however fast the clicks come: the button is disabled only from the next render on. */
export function useCompleteOnce() {
  const runningRef = useRef(false)
  const [running, setRunning] = useState(false)

  const start = async (complete: () => Promise<void>) => {
    if (runningRef.current) return
    runningRef.current = true
    setRunning(true)
    try {
      await complete()
    } finally {
      runningRef.current = false
      setRunning(false)
    }
  }

  return { running, start }
}
