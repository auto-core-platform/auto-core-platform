import { i18n } from '@/lib/i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { isAbortError } from '@/lib/error-utils'
import { getSaveErrorMessage } from '@/lib/save-error-message'

export const DOCUMENT_AUTOSAVE_DEBOUNCE_MS = 750

export type DocumentSaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'invalid'

export type DebouncedAutoSaveTriggerOptions = {
  immediate?: boolean
}

export type UseDebouncedAutoSaveOptions<TSnapshot> = {
  enabled?: boolean
  debounceMs?: number
  initialStatus?: DocumentSaveStatus
  save: (snapshot: TSnapshot, signal: AbortSignal) => Promise<void>
  shouldSave?: (snapshot: TSnapshot) => boolean
  onError?: (error: unknown) => void
}

/** Hands a failed save to the caller's handler, or shows the default error toast. */
function reportSaveError(error: unknown, onError?: (error: unknown) => void) {
  if (onError) {
    onError(error)
    return
  }
  toast.error(i18n.t('common:documentSave.error'), {
    description: getSaveErrorMessage(error),
  })
}

export function useDebouncedAutoSave<TSnapshot>({
  enabled = true,
  debounceMs = DOCUMENT_AUTOSAVE_DEBOUNCE_MS,
  initialStatus = 'idle',
  save,
  shouldSave,
  onError,
}: UseDebouncedAutoSaveOptions<TSnapshot>) {
  const [saveStatus, setSaveStatus] = useState<DocumentSaveStatus>(initialStatus)
  const autoSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  /** Bumped by markInvalid; a save that was already running must not report "saved" over it. */
  const invalidEpochRef = useRef(0)
  /** Snapshot waiting for the debounce timer; flush() saves it right away. */
  const pendingSnapshotRef = useRef<{ snapshot: TSnapshot } | null>(null)
  /** The save that is running now, so flush() can wait for it. */
  const inFlightRef = useRef<Promise<boolean> | null>(null)
  /** Outcome of the latest finished save or markInvalid, for flush() when nothing is waiting. */
  const lastOkRef = useRef(initialStatus !== 'error' && initialStatus !== 'invalid')

  const clearPendingSave = useCallback(() => {
    pendingSnapshotRef.current = null
    if (autoSaveTimeoutRef.current) {
      clearTimeout(autoSaveTimeoutRef.current)
      autoSaveTimeoutRef.current = null
    }
  }, [])

  const abortInFlightSave = useCallback(() => {
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
  }, [])

  const runSave = useCallback(
    async (snapshot: TSnapshot): Promise<boolean> => {
      if (shouldSave && !shouldSave(snapshot)) {
        lastOkRef.current = false
        return false
      }

      abortInFlightSave()
      const controller = new AbortController()
      abortControllerRef.current = controller

      const epochAtStart = invalidEpochRef.current
      setSaveStatus('saving')
      try {
        await save(snapshot, controller.signal)
        if (controller.signal.aborted || invalidEpochRef.current !== epochAtStart) return false
        lastOkRef.current = true
        setSaveStatus('saved')
        return true
      } catch (error: unknown) {
        if (!isAbortError(error)) {
          lastOkRef.current = false
          setSaveStatus('error')
          reportSaveError(error, onError)
        }
        return false
      }
    },
    [abortInFlightSave, onError, save, shouldSave],
  )

  const performAutoSave = useCallback(
    (snapshot: TSnapshot): Promise<boolean> => {
      const run: Promise<boolean> = runSave(snapshot).finally(() => {
        if (inFlightRef.current === run) inFlightRef.current = null
      })
      inFlightRef.current = run
      return run
    },
    [runSave],
  )

  const triggerAutoSave = useCallback(
    (
      snapshot: TSnapshot,
      options?: DebouncedAutoSaveTriggerOptions,
    ): Promise<void> => {
      if (!enabled) return Promise.resolve()

      clearPendingSave()

      if (options?.immediate) {
        return performAutoSave(snapshot).then(() => undefined)
      }

      pendingSnapshotRef.current = { snapshot }
      autoSaveTimeoutRef.current = setTimeout(() => {
        pendingSnapshotRef.current = null
        autoSaveTimeoutRef.current = null
        void performAutoSave(snapshot)
      }, debounceMs)
      return Promise.resolve()
    },
    [clearPendingSave, debounceMs, enabled, performAutoSave],
  )

  /**
   * Saves a waiting change now and waits for a running save.
   * Resolves `false` when the last save failed or the input is not saveable.
   */
  const flush = useCallback(async (): Promise<boolean> => {
    const pending = pendingSnapshotRef.current
    if (pending) {
      clearPendingSave()
      return performAutoSave(pending.snapshot)
    }
    if (inFlightRef.current) return inFlightRef.current
    return lastOkRef.current
  }, [clearPendingSave, performAutoSave])

  useEffect(() => {
    return () => {
      clearPendingSave()
      abortInFlightSave()
    }
  }, [abortInFlightSave, clearPendingSave])

  const markIdle = useCallback(() => {
    setSaveStatus('idle')
  }, [])

  const markSaved = useCallback(() => {
    lastOkRef.current = true
    setSaveStatus('saved')
  }, [])

  /** Input is not saveable: drop any pending save and show "not saved" instead of a stale "saved". */
  const markInvalid = useCallback(() => {
    clearPendingSave()
    lastOkRef.current = false
    invalidEpochRef.current += 1
    setSaveStatus('invalid')
  }, [clearPendingSave])

  return {
    saveStatus,
    triggerAutoSave,
    flush,
    clearPendingSave,
    abortInFlightSave,
    markIdle,
    markSaved,
    markInvalid,
  }
}
