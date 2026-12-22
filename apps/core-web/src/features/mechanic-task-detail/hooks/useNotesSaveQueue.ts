import { useCallback, useRef, useState, type MutableRefObject } from 'react'
import { useSaveDiagnostics } from '@/api/mechanic'
import type { SaveState } from '../types'
import { isRetryableSaveError } from './useNotesAutoFlush'

type UseNotesSaveQueueOptions = {
  taskId: string
  /** The text in the field. */
  notesValueRef: MutableRefObject<string>
  /** What the server is known to have. */
  serverNotesRef: MutableRefObject<string>
  markSaved: (value: string) => void
  cancelPendingSave: () => void
  setSaveState: (next: SaveState | ((state: SaveState) => SaveState)) => void
}

/** Saves run one after another, so an older text can never overwrite a newer one on the server. */
export function useNotesSaveQueue({
  taskId,
  notesValueRef,
  serverNotesRef,
  markSaved,
  cancelPendingSave,
  setSaveState,
}: UseNotesSaveQueueOptions) {
  const { mutateAsync } = useSaveDiagnostics()
  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve())
  const [retryable, setRetryable] = useState(false)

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
    [mutateAsync, taskId, markSaved, notesValueRef, setSaveState],
  )

  const flushAndSaveNotes = useCallback(async (): Promise<void> => {
    cancelPendingSave()
    await persist(notesValueRef.current)
  }, [cancelPendingSave, persist, notesValueRef])

  /** Saves what the server does not have yet. False: it could not be saved, the text stays. */
  const run = useCallback(async (): Promise<boolean> => {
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
  }, [cancelPendingSave, persist, notesValueRef, serverNotesRef, setSaveState])

  return { persist, flushAndSaveNotes, flushPendingNotes: { run, retryable } }
}
