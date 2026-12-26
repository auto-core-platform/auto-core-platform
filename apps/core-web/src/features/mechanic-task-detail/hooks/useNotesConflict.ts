import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useFetchLatestMechanicNotes } from '@/api/mechanic'

/** The notes changed elsewhere: what the own text started from and what the server holds now. */
export type NotesConflict = { base: string; theirs: string }

/** `retry`: the newer notes were an own save; `taken`: nothing own to keep; `kept`: the mechanic decides. */
export type RefusedSaveOutcome = 'retry' | 'taken' | 'kept' | 'unknown'

type UseNotesConflictOptions = {
  taskId: string
  notesValueRef: { readonly current: string }
  serverNotesRef: { current: string }
  /** Shows the server notes in the field. */
  takeServerNotes: (text: string) => void
  cancelPendingSave: () => void
}

/** Refused saves of the mechanic notes (AUT-4382); the typed text stays until the mechanic chooses. */
export function useNotesConflict({
  taskId,
  notesValueRef,
  serverNotesRef,
  takeServerNotes,
  cancelPendingSave,
}: UseNotesConflictOptions) {
  const { t } = useTranslation('workshop')
  const fetchLatest = useFetchLatestMechanicNotes()
  const [conflict, setConflict] = useState<NotesConflict | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => setConflict(null), [taskId])

  /** Keeps the own text next to the newer notes. */
  const hold = useCallback((next: NotesConflict) => {
    cancelPendingSave()
    setConflict(next)
  }, [cancelPendingSave])

  /** `ownUnconfirmed`: texts sent from here whose answer was lost. */
  const onRefused = useCallback(
    async (ownUnconfirmed: ReadonlySet<string>): Promise<RefusedSaveOutcome> => {
      let theirs: string
      try {
        theirs = await fetchLatest(taskId)
      } catch {
        return 'unknown'
      }
      const base = serverNotesRef.current
      if (ownUnconfirmed.has(theirs)) {
        serverNotesRef.current = theirs
        return 'retry'
      }
      if (notesValueRef.current === base) {
        takeServerNotes(theirs)
        return 'taken'
      }
      hold({ base, theirs })
      // The page was left: the local draft brings both versions back when the task is opened again.
      if (!mountedRef.current) {
        toast.error(t('mechanic.taskDetail.notesUnsaved'), { id: `notes-conflict-${taskId}`, duration: Infinity })
      }
      return 'kept'
    },
    [fetchLatest, taskId, serverNotesRef, notesValueRef, takeServerNotes, hold, t],
  )

  const close = useCallback(() => setConflict(null), [])

  return { conflict, hold, close, onRefused }
}
