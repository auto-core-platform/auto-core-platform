import { useCallback, useRef, useState } from 'react'

/** The draft conflict the user has to answer. Every conflict has its own id, so an answer never closes a newer one. */
export function useCheckInConflict() {
  const lastId = useRef(0)
  const [conflict, setConflict] = useState<{ id: number; completedRemotely: boolean } | null>(null)
  const openConflict = useCallback((completedRemotely: boolean) => {
    lastId.current += 1
    setConflict({ id: lastId.current, completedRemotely })
  }, [])
  const closeConflict = useCallback((id: number) => {
    setConflict((current) => (current?.id === id ? null : current))
  }, [])
  return { conflict, openConflict, closeConflict }
}
