import { useCallback, useRef, useState, type MutableRefObject } from 'react'
import { ClientValidationError } from '@/api/api-error'
import { useSaveDiagnostics } from '@/api/mechanic'
import { isUnsentError } from '@/api/offline-write-error'
import { getErrorCode } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { TASK_NOTES_STALE_CODE } from '@/pages/workshop/order-field-conflict'
import type { SaveState } from '../types'
import { isRetryableSaveError } from './useNotesAutoFlush'
import type { RefusedSaveOutcome } from './useNotesConflict'

type UseNotesSaveQueueOptions = {
  taskId: string
  /** The text in the field. */
  notesValueRef: MutableRefObject<string>
  /** What the server is known to have. */
  serverNotesRef: MutableRefObject<string>
  markSaved: (value: string) => void
  cancelPendingSave: () => void
  setSaveState: (next: SaveState | ((state: SaveState) => SaveState)) => void
  /** A save refused because the notes changed elsewhere. */
  onRefused: (ownUnconfirmed: ReadonlySet<string>) => Promise<RefusedSaveOutcome>
  /** Changes when waiting saves become void. */
  epochRef: { readonly current: number }
}

/** Saves run one after another, so an older text can never overwrite a newer one on the server. */
export function useNotesSaveQueue({
  taskId,
  notesValueRef,
  serverNotesRef,
  markSaved,
  cancelPendingSave,
  setSaveState,
  onRefused,
  epochRef,
}: UseNotesSaveQueueOptions) {
  const { mutateAsync } = useSaveDiagnostics()
  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve())
  const [retryable, setRetryable] = useState(false)
  const unconfirmedRef = useRef(new Set<string>())

  /** Sends the text together with the notes it was typed on (AUT-4382). */
  const write = useCallback(
    async (value: string, epoch: number): Promise<void> => {
      const send = () =>
        mutateAsync({ taskId, payload: { mechanicNotes: value, expectedMechanicNotes: serverNotesRef.current } })
      try {
        await send()
      } catch (error) {
        if (getErrorCode(error) !== TASK_NOTES_STALE_CODE) {
          unconfirmedRef.current.add(value)
          throw error
        }
        if (epoch !== epochRef.current || (await onRefused(unconfirmedRef.current)) !== 'retry') throw error
        await send()
      }
      unconfirmedRef.current.clear()
    },
    [mutateAsync, taskId, serverNotesRef, onRefused, epochRef],
  )

  /** Queues a save; the indicator only reports the outcome of the text that is still current. */
  const persist = useCallback(
    (value: string): Promise<void> => {
      // The text belongs to the notes as they are now, not as they are when its turn comes.
      const epoch = epochRef.current
      const run = saveQueueRef.current.then(async () => {
        if (epoch !== epochRef.current) throw new ClientValidationError(i18n.t('errors:codes.WORKSHOP_TASK_NOTES_STALE'))
        setSaveState('saving')
        try {
          await write(value, epoch)
        } catch (error) {
          // Voided while running: the field and the indicator already show what applies now.
          if (epoch !== epochRef.current) throw error
          // A refused save blocks newer text too, so it shows even when the mechanic typed on.
          if (value === notesValueRef.current || getErrorCode(error) === TASK_NOTES_STALE_CODE) {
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
    [write, markSaved, notesValueRef, setSaveState, epochRef],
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
      // Without network this is expected and the page says so.
      if (!isUnsentError(error)) console.error('[MechanicTaskDetail] Saving diagnostics failed:', error)
      return false
    }
  }, [cancelPendingSave, persist, notesValueRef, serverNotesRef, setSaveState])

  return { persist, flushAndSaveNotes, flushPendingNotes: { run, retryable } }
}
