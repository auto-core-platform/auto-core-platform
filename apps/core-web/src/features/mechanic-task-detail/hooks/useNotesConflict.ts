import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useFetchLatestMechanicNotes } from '@/api/mechanic'
import type { SaveState } from '../types'
import type { MechanicNotesDraft } from './useMechanicNotesDraft'

/** The notes changed elsewhere: what the own text started from and what the server holds now. */
export type NotesConflict = { base: string; theirs: string }

/**
 * `retry`: the newer notes were an own save; `taken`: nothing own to keep; `kept`: the mechanic decides;
 * `superseded`: decided in the meantime.
 */
export type RefusedSaveOutcome = 'retry' | 'taken' | 'kept' | 'superseded' | 'unknown'

type UseNotesConflictOptions = {
  taskId: string
  draft: MechanicNotesDraft
  notesValueRef: { current: string }
  serverNotesRef: { current: string }
  setNotesValue: (text: string) => void
  setSaveState: (state: SaveState) => void
  cancelPendingSave: () => void
}

/** Refused saves of the mechanic notes (AUT-4382); the typed text stays until the mechanic chooses. */
export function useNotesConflict({
  taskId,
  draft,
  notesValueRef,
  serverNotesRef,
  setNotesValue,
  setSaveState,
  cancelPendingSave,
}: UseNotesConflictOptions) {
  const { t } = useTranslation('workshop')
  const fetchLatest = useFetchLatestMechanicNotes()
  const [conflict, setConflict] = useState<NotesConflict | null>(null)
  const mountedRef = useRef(true)
  // Counts the times the server notes were taken over or a choice was made; saves from before are void.
  const epochRef = useRef(0)

  /** Voids every waiting save: its text belongs to notes that no longer apply. */
  const supersede = useCallback(() => {
    epochRef.current += 1
    cancelPendingSave()
  }, [cancelPendingSave])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => setConflict(null), [taskId])

  /** Puts a text into the field; a flush before the next render already sees it. */
  const showText = useCallback((value: string) => {
    notesValueRef.current = value
    setNotesValue(value)
  }, [notesValueRef, setNotesValue])

  /** Shows the server notes in the field and drops the own text. */
  const takeServerNotes = useCallback((text: string) => {
    supersede()
    serverNotesRef.current = text
    showText(text)
    draft.clear()
    setSaveState('idle')
  }, [supersede, draft, serverNotesRef, showText, setSaveState])

  /** Keeps the own text next to the newer notes. */
  const hold = useCallback((next: NotesConflict) => {
    cancelPendingSave()
    setConflict(next)
  }, [cancelPendingSave])

  /** `ownUnconfirmed`: texts sent from here whose answer was lost. */
  const onRefused = useCallback(
    async (ownUnconfirmed: ReadonlySet<string>): Promise<RefusedSaveOutcome> => {
      const epoch = epochRef.current
      let theirs: string
      try {
        theirs = await fetchLatest(taskId)
      } catch {
        return 'unknown'
      }
      if (epoch !== epochRef.current) return 'superseded'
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

  const close = useCallback(() => {
    supersede()
    setConflict(null)
  }, [supersede])

  return { conflict, hold, close, onRefused, showText, takeServerNotes, epochRef }
}
