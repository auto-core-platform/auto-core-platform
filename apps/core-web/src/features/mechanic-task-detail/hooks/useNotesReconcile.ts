import { useEffect } from 'react'
import type { SaveState } from '../types'
import type { MechanicNotesDraft } from './useMechanicNotesDraft'
import type { NotesConflict } from './useNotesConflict'

export type DraftRecord = { text: string; baseNotes: string }

type UseNotesReconcileOptions = {
  /** Filled here; the initial load calls it once the local draft is read. */
  restoreDraftRef: { current: (record: DraftRecord) => void }
  draft: MechanicNotesDraft
  conflict: NotesConflict | null
  hold: (conflict: NotesConflict) => void
  close: () => void
  serverNotesRef: { current: string }
  showText: (text: string) => void
  takeServerNotes: (text: string) => void
  setSaveState: (state: SaveState) => void
  changeNotes: (text: string) => void
  persist: (text: string) => Promise<void>
}

/** Brings the own text together with the server notes: after restoring a draft and after the mechanic's choice. */
export function useNotesReconcile({
  restoreDraftRef,
  draft,
  conflict,
  hold,
  close,
  serverNotesRef,
  showText,
  takeServerNotes,
  setSaveState,
  changeNotes,
  persist,
}: UseNotesReconcileOptions) {
  const restoreDraft = ({ text, baseNotes }: DraftRecord) => {
    const serverNotes = serverNotesRef.current
    if (baseNotes === serverNotes) return changeNotes(text)
    // Changed elsewhere since the draft was typed: offer both instead of dropping the own text.
    serverNotesRef.current = baseNotes
    showText(text)
    setSaveState('error')
    hold({ base: baseNotes, theirs: serverNotes })
  }

  useEffect(() => {
    restoreDraftRef.current = restoreDraft
  })

  /** `value` is saved over the newer notes; undefined keeps them and drops the own text. */
  const resolveConflict = (value: string | undefined) => {
    if (!conflict) return
    close()
    if (value === undefined) return takeServerNotes(conflict.theirs)
    serverNotesRef.current = conflict.theirs
    showText(value)
    draft.save(value, conflict.theirs)
    void persist(value).catch((err: unknown) => {
      console.error('[MechanicTaskDetail] Saving diagnostics failed:', err)
    })
  }

  return { resolveConflict }
}
