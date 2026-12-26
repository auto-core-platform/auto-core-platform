import { useCallback, useEffect, useRef, useState } from 'react'
import { DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS } from '../constants'
import type { SaveState } from '../types'
import { NO_MECHANIC_NOTES_DRAFT, type MechanicNotesDraft } from './useMechanicNotesDraft'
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
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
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

  const cancelPendingSave = useCallback(() => {
    if (autoSaveTimerRef.current !== null) {
      clearTimeout(autoSaveTimerRef.current)
      autoSaveTimerRef.current = null
    }
  }, [])

  const showText = useCallback((value: string) => {
    notesValueRef.current = value
    setNotesValue(value)
  }, [])

  const takeServerNotes = useCallback((text: string) => {
    serverNotesRef.current = text
    showText(text)
    draft.clear()
    setSaveState('idle')
  }, [draft, serverNotesRef, showText])

  const { conflict, hold, close, onRefused } = useNotesConflict({
    taskId,
    notesValueRef,
    serverNotesRef,
    takeServerNotes,
    cancelPendingSave,
  })

  const { persist, flushAndSaveNotes: saveCurrentNotes, flushPendingNotes } = useNotesSaveQueue({
    onRefused,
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
    cancelPendingSave()
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null
      void persist(value).catch((err: unknown) => {
        console.error('[MechanicTaskDetail] Auto-save diagnostics failed:', err)
      })
    }, DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)
  }

  const { restoreDraft, resolveConflict } = useNotesReconcile({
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

  useEffect(() => {
    restoreDraftRef.current = restoreDraft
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
