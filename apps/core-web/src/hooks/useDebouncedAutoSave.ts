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

  const clearPendingSave = useCallback(() => {
    if (autoSaveTimeoutRef.current) {
      clearTimeout(autoSaveTimeoutRef.current)
      autoSaveTimeoutRef.current = null
    }
  }, [])

  const abortInFlightSave = useCallback(() => {
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
  }, [])

  const performAutoSave = useCallback(
    async (snapshot: TSnapshot) => {
      if (shouldSave && !shouldSave(snapshot)) return

      abortInFlightSave()
      const controller = new AbortController()
      abortControllerRef.current = controller

      const epochAtStart = invalidEpochRef.current
      setSaveStatus('saving')
      try {
        await save(snapshot, controller.signal)
        if (controller.signal.aborted) return
        if (invalidEpochRef.current !== epochAtStart) return
        setSaveStatus('saved')
      } catch (error: unknown) {
        if (isAbortError(error)) return
        setSaveStatus('error')
        if (onError) {
          onError(error)
          return
        }
        toast.error(i18n.t('common:documentSave.error'), {
          description: getSaveErrorMessage(error),
        })
      }
    },
    [abortInFlightSave, onError, save, shouldSave],
  )

  const triggerAutoSave = useCallback(
    (
      snapshot: TSnapshot,
      options?: DebouncedAutoSaveTriggerOptions,
    ): Promise<void> => {
      if (!enabled) return Promise.resolve()

      clearPendingSave()

      if (options?.immediate) {
        return performAutoSave(snapshot)
      }

      autoSaveTimeoutRef.current = setTimeout(() => {
        void performAutoSave(snapshot)
      }, debounceMs)
      return Promise.resolve()
    },
    [clearPendingSave, debounceMs, enabled, performAutoSave],
  )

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
    setSaveStatus('saved')
  }, [])

  /** Input is not saveable: drop any pending save and show "not saved" instead of a stale "saved". */
  const markInvalid = useCallback(() => {
    clearPendingSave()
    invalidEpochRef.current += 1
    setSaveStatus('invalid')
  }, [clearPendingSave])

  return {
    saveStatus,
    triggerAutoSave,
    clearPendingSave,
    abortInFlightSave,
    markIdle,
    markSaved,
    markInvalid,
  }
}
