import { useEffect } from 'react'

import { setGlobalUndoRunner } from '@/features/interaction/undo-eligible-entry-store'

/** Lets Cmd+K take back the last change of the internal notes while the order is open; the toast offers it first. */
export function useNotesUndoRunner(runNotesUndo: (orderId: string) => Promise<void>) {
  useEffect(() => {
    setGlobalUndoRunner((orderId) => {
      void runNotesUndo(orderId)
    })
    return () => setGlobalUndoRunner(null)
  }, [runNotesUndo])
}
