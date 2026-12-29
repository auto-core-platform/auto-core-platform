import { useEffect, useLayoutEffect, useRef } from 'react'
import { useBeforeUnloadGuard } from '@/hooks/useBeforeUnloadGuard'

/**
 * AUT-4035: browser back/forward removes an open editor without a blur, so its draft is saved when it goes away.
 * Reload and tab close cannot wait for a save: the browser asks while `dirty`.
 */
export function useSaveOnLeave(dirty: boolean, save: () => void) {
  const latest = useRef({ dirty, save })
  useLayoutEffect(() => {
    latest.current = { dirty, save }
  })
  useEffect(
    () => () => {
      if (latest.current.dirty) latest.current.save()
    },
    [],
  )
  useBeforeUnloadGuard(dirty)
}
