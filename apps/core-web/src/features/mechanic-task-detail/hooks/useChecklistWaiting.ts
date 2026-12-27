import { useEffect, useState } from 'react'
import { useMutationState } from '@tanstack/react-query'
import { mechanicChecklistUpdateKey } from '@/api/mechanic'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'

/**
 * AUT-3198: true while checklist input of this task waits for the connection: a save that is held until the network is
 * back, or a note typed offline. Both live in memory only, so the page asks before they are lost.
 */
export function useChecklistWaiting(taskId: string, onWaitingChange?: (waiting: boolean) => void) {
  const online = useOnlineStatus()
  const [unsavedNotes, setUnsavedNotes] = useState(false)
  const heldSaves = useMutationState({
    filters: { mutationKey: mechanicChecklistUpdateKey },
    select: ({ state }) => state.isPaused && (state.variables as { taskId: string }).taskId === taskId,
  })
  const waiting = !online && (unsavedNotes || heldSaves.includes(true))

  useEffect(() => onWaitingChange?.(waiting), [waiting, onWaitingChange])

  return { waiting, setUnsavedNotes }
}
