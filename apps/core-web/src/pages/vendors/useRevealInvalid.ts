import { useCallback, useEffect, useRef, useState } from 'react'
import { revealFirst } from './reveal-first'

/** Focuses the first wrong field after each request: the dialog is longer than the screen. */
export function useRevealInvalid() {
  const formRef = useRef<HTMLFormElement>(null)
  const [requests, setRequests] = useState(0)
  useEffect(() => {
    if (requests === 0) return
    // A reopened dialog mounts its form (and takes the focus) just after this commit.
    const timer = window.setTimeout(() => revealFirst(formRef.current, '[aria-invalid="true"]'))
    return () => window.clearTimeout(timer)
  }, [requests])
  const revealInvalid = useCallback(() => setRequests((count) => count + 1), [])
  return { formRef, revealInvalid }
}
