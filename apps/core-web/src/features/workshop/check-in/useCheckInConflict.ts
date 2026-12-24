import { useCallback, useRef, useState } from 'react'

type CheckInConflict = { id: number; completedRemotely: boolean }

/** The draft conflict the user has to answer. Every conflict has its own id, so an answer never closes a newer one. */
export function useCheckInConflict() {
  const lastId = useRef(0)
  // Read by callbacks that run before the next render.
  const openRef = useRef<CheckInConflict | null>(null)
  const [conflict, setConflict] = useState<CheckInConflict | null>(null)
  const openConflict = useCallback((completedRemotely: boolean) => {
    // A completed check-in stays completed, and its dialog has only one answer.
    if (openRef.current?.completedRemotely) return
    lastId.current += 1
    openRef.current = { id: lastId.current, completedRemotely }
    setConflict(openRef.current)
  }, [])
  const closeConflict = useCallback((id: number) => {
    if (openRef.current?.id !== id) return
    openRef.current = null
    setConflict(null)
  }, [])
  const isConflictOpen = useCallback(() => openRef.current !== null, [])
  return { conflict, openConflict, closeConflict, isConflictOpen }
}
