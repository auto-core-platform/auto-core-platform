import { useCallback, useEffect, useRef, useState } from 'react'
import { useSaveDiagnostics } from '@/api/mechanic'
import { DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS } from '../constants'
import type { SaveState } from '../types'
import { NO_MECHANIC_NOTES_DRAFT, type MechanicNotesDraft } from './useMechanicNotesDraft'
import { useNotesDraftSync } from './useNotesDraftSync'
import { isRetryableSaveError, useNotesAutoFlush } from './useNotesAutoFlush'

export { DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS }

type UseDiagnosticsAutosaveOptions = {
  taskId: string
  initialNotes: string | null | undefined
  /** Local copy of unsynced notes (survives reload and offline); none by default. */
  draft?: MechanicNotesDraft
}

/**
 * The local draft to restore: only while the server still has the notes the draft was typed on top of.
 * A draft of notes that were changed elsewhere in the meantime (or equal to the server) is dropped.
 */
async function loadRestorableDraft(draft: MechanicNotesDraft, serverNotes: string): Promise<string | null> {
  const record = await draft.load()
  if (!record) return null
  if (record.baseNotes !== serverNotes || record.text === serverNotes) {
    draft.clear()
    return null
  }
  return record.text
}

/** Puts the restorable draft back, unless the mechanic has already started typing. */
async function restoreLocalDraft(
  draft: MechanicNotesDraft,
  serverNotes: string,
  currentNotes: () => string,
  apply: (text: string) => void,
) {
  const text = await loadRestorableDraft(draft, serverNotes)
  if (text !== null && currentNotes() === serverNotes) apply(text)
}

export function useDiagnosticsAutosave({
  taskId,
  initialNotes,
  draft = NO_MECHANIC_NOTES_DRAFT,
}: UseDiagnosticsAutosaveOptions) {
  const saveDiagnostics = useSaveDiagnostics()
  const [notesValue, setNotesValue] = useState('')
  const [notesInitialized, setNotesInitialized] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const notesValueRef = useRef(notesValue)
  const { serverNotesRef, markSaved } = useNotesDraftSync(draft, notesValueRef)
  const syncDraftRef = useRef<(value: string) => void>(() => undefined)
  // Saves run one after another, so an older text can never overwrite a newer one on the server.
  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve())
  const [retryable, setRetryable] = useState(false)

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
    void restoreLocalDraft(draft, serverNotes, () => notesValueRef.current, (text) => syncDraftRef.current(text))
  }, [initialNotes, notesInitialized, draft, serverNotesRef])

  const cancelPendingSave = useCallback(() => {
    if (autoSaveTimerRef.current !== null) {
      clearTimeout(autoSaveTimerRef.current)
      autoSaveTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      cancelPendingSave()
    }
  }, [cancelPendingSave])

  const { mutateAsync } = saveDiagnostics
  /** Queues a save; the indicator only reports the outcome of the text that is still current. */
  const persist = useCallback(
    (value: string): Promise<void> => {
      const run = saveQueueRef.current.then(async () => {
        setSaveState('saving')
        try {
          await mutateAsync({ taskId, payload: { mechanicNotes: value } })
        } catch (error) {
          if (value === notesValueRef.current) {
            setRetryable(isRetryableSaveError(error))
            setSaveState('error')
          }
          throw error
        }
        markSaved(value)
        if (value === notesValueRef.current) setSaveState('saved')
      })
      saveQueueRef.current = run.catch(() => undefined)
      return run
    },
    [mutateAsync, taskId, markSaved],
  )

  const flushAndSaveNotes = useCallback(async (): Promise<void> => {
    cancelPendingSave()
    await persist(notesValueRef.current)
  }, [cancelPendingSave, persist])

  /** Saves what the server does not have yet. False: it could not be saved, the text stays. */
  const flushPendingNotes = useCallback(async (): Promise<boolean> => {
    cancelPendingSave()
    await saveQueueRef.current
    const value = notesValueRef.current
    if (value === serverNotesRef.current) {
      setSaveState((state) => (state === 'idle' ? state : 'saved'))
      return true
    }
    try {
      await persist(value)
      return true
    } catch (error) {
      console.error('[MechanicTaskDetail] Saving diagnostics failed:', error)
      return false
    }
  }, [cancelPendingSave, persist, serverNotesRef])

  useNotesAutoFlush(flushPendingNotes, saveState === 'error' && retryable)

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

  useEffect(() => {
    syncDraftRef.current = handleNotesChange
  })

  return {
    notesValue,
    saveState,
    handleNotesChange,
    cancelPendingSave,
    flushAndSaveNotes,
    flushPendingNotes,
  }
}
