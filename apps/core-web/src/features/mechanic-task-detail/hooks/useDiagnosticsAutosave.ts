import { useCallback, useEffect, useRef, useState } from 'react'
import { isUnsentError } from '@/api/offline-write-error'
import { DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS } from '../constants'
import type { SaveState } from '../types'
import { NO_MECHANIC_NOTES_DRAFT, type MechanicNotesDraft } from './useMechanicNotesDraft'
import { useDebouncedSave } from './useDebouncedSave'
import { useNotesDraftSync } from './useNotesDraftSync'
import { useNotesAutoFlush } from './useNotesAutoFlush'
import { useNotesSaveQueue } from './useNotesSaveQueue'
import { useNotesConflict } from './useNotesConflict'
import { useNotesReconcile, type DraftRecord } from './useNotesReconcile'

export { DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS }

type UseDiagnosticsAutosaveOptions = {
  taskId: string
  initialNotes: string | null | undefined
  /** Local copy of unsynced notes (survives reload and offline); none by default. */
  draft?: MechanicNotesDraft
}

/** The local draft to restore; one equal to the server notes is dropped. */
async function loadRestorableDraft(draft: MechanicNotesDraft, serverNotes: string): Promise<DraftRecord | null> {
  const record = await draft.load()
  if (!record) return null
  if (record.text === serverNotes) {
    draft.clear()
    return null
  }
  return record
}

/** Puts the restorable draft back, unless the mechanic has already started typing. */
async function restoreLocalDraft(
  draft: MechanicNotesDraft,
  serverNotes: string,
  currentNotes: () => string,
  apply: (record: DraftRecord) => void,
) {
  const record = await loadRestorableDraft(draft, serverNotes)
  if (record && currentNotes() === serverNotes) apply(record)
}

export function useDiagnosticsAutosave({
  taskId,
  initialNotes,
  draft = NO_MECHANIC_NOTES_DRAFT,
}: UseDiagnosticsAutosaveOptions) {
  const [notesValue, setNotesValue] = useState('')
  const [notesInitialized, setNotesInitialized] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const notesValueRef = useRef(notesValue)
  const { serverNotesRef, markSaved } = useNotesDraftSync(draft, notesValueRef)
  const restoreDraftRef = useRef<(record: DraftRecord) => void>(() => undefined)

  useEffect(() => {
    setNotesInitialized(false)
    notesValueRef.current = ''
    setNotesValue('')
  }, [taskId])

  useEffect(() => {
    if (initialNotes === undefined || notesInitialized) return
    const serverNotes = initialNotes ?? ''
    // Ref first: a flush before the next render must not read an empty field and wipe the server notes.
    notesValueRef.current = serverNotes
    setNotesValue(serverNotes)
    setNotesInitialized(true)
    serverNotesRef.current = serverNotes
    // Notes that never reached the server (reload, offline) come back from the local draft and are saved again.
    void restoreLocalDraft(draft, serverNotes, () => notesValueRef.current, (record) => restoreDraftRef.current(record))
  }, [initialNotes, notesInitialized, draft, serverNotesRef])

  const { cancelPendingSave, scheduleSave } = useDebouncedSave()

  const { conflict, hold, close, onRefused, showText, takeServerNotes, epochRef } = useNotesConflict({
    taskId,
    draft,
    notesValueRef,
    serverNotesRef,
    setNotesValue,
    setSaveState,
    cancelPendingSave,
  })

  const { persist, flushAndSaveNotes: saveCurrentNotes, flushPendingNotes } = useNotesSaveQueue({
    onRefused,
    epochRef,
    taskId,
    notesValueRef,
    serverNotesRef,
    markSaved,
    cancelPendingSave,
    setSaveState,
  })
  // Also saves on unmount, which cancels the pending debounce timer first.
  useNotesAutoFlush(flushPendingNotes.run, saveState === 'error' && flushPendingNotes.retryable)

  /** Saves the notes now; `replacement` puts that text into the field first. */
  const flushAndSaveNotes = useCallback(async (replacement?: string): Promise<void> => {
    if (replacement !== undefined) {
      showText(replacement)
      draft.save(replacement, serverNotesRef.current)
    }
    await saveCurrentNotes()
  }, [saveCurrentNotes, draft, serverNotesRef, showText])

  const handleNotesChange = (value: string) => {
    // Set at once: a flush right after the last keystroke must see it.
    notesValueRef.current = value
    setNotesValue(value)
    setSaveState('saving')
    draft.save(value, serverNotesRef.current)
    scheduleSave(() => {
      void persist(value).catch((err: unknown) => {
        if (!isUnsentError(err)) console.error('[MechanicTaskDetail] Auto-save diagnostics failed:', err)
      })
    })
  }

  const { resolveConflict } = useNotesReconcile({
    restoreDraftRef,
    draft,
    conflict,
    hold,
    close,
    serverNotesRef,
    showText,
    takeServerNotes,
    setSaveState,
    changeNotes: handleNotesChange,
    persist,
  })

  return {
    notesValue,
    saveState,
    handleNotesChange,
    cancelPendingSave,
    flushAndSaveNotes,
    flushPendingNotes: flushPendingNotes.run,
    notesConflict: conflict,
    resolveConflict,
  }
}
