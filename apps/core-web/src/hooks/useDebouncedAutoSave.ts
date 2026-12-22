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

type SaveTracking<TSnapshot> = {
  pending: { snapshot: TSnapshot } | null
  inFlight: Promise<boolean> | null
  lastOk: boolean
}

type SaveOutcome = { kind: 'saved' } | { kind: 'dropped' } | { kind: 'failed'; error: unknown }

/** Runs one save: `dropped` when it was aborted or overtaken, `failed` for a real error. */
async function attemptSave(run: () => Promise<void>, isStale: () => boolean): Promise<SaveOutcome> {
  try {
    await run()
    return isStale() ? { kind: 'dropped' } : { kind: 'saved' }
  } catch (error: unknown) {
    return isAbortError(error) ? { kind: 'dropped' } : { kind: 'failed', error }
  }
}

/** What flush() waits for: the waiting change (saved now), else the running save, else the last outcome. */
function settleFlush<TSnapshot>(
  pending: { snapshot: TSnapshot } | null,
  inFlight: Promise<boolean> | null,
  lastOk: boolean,
  savePending: (snapshot: TSnapshot) => Promise<boolean>,
): Promise<boolean> {
  if (pending) return savePending(pending.snapshot)
  return inFlight ?? Promise.resolve(lastOk)
}

type SaveContext<TSnapshot> = {
  save: (snapshot: TSnapshot, signal: AbortSignal) => Promise<void>
  shouldSave?: (snapshot: TSnapshot) => boolean
  onError?: (error: unknown) => void
  abortInFlightSave: () => void
  abortControllerRef: { current: AbortController | null }
  invalidEpochRef: { current: number }
  track: { lastOk: boolean }
  setSaveStatus: (status: DocumentSaveStatus) => void
}

/** One tracked save: aborts the running one, sets the status and records the outcome for flush(). */
async function executeSave<TSnapshot>(snapshot: TSnapshot, ctx: SaveContext<TSnapshot>): Promise<boolean> {
  if (ctx.shouldSave && !ctx.shouldSave(snapshot)) {
    ctx.track.lastOk = false
    return false
  }

  ctx.abortInFlightSave()
  const controller = new AbortController()
  ctx.abortControllerRef.current = controller

  const epochAtStart = ctx.invalidEpochRef.current
  ctx.setSaveStatus('saving')
  const outcome = await attemptSave(
    () => ctx.save(snapshot, controller.signal),
    () => controller.signal.aborted || ctx.invalidEpochRef.current !== epochAtStart,
  )
  if (outcome.kind === 'failed') {
    ctx.track.lastOk = false
    ctx.setSaveStatus('error')
    reportSaveError(outcome.error, ctx.onError)
  }
  if (outcome.kind === 'saved') {
    ctx.track.lastOk = true
    ctx.setSaveStatus('saved')
  }
  return outcome.kind === 'saved'
}

/** Remembers the running save in `ref` until it settles, so flush() can wait for it. */
function trackInFlight(track: { inFlight: Promise<boolean> | null }, promise: Promise<boolean>): Promise<boolean> {
  const tracked: Promise<boolean> = promise.finally(() => {
    if (track.inFlight === tracked) track.inFlight = null
  })
  track.inFlight = tracked
  return tracked
}

/** A change is waiting for the debounce or still being saved. */
function isSaveOutstanding(track: { pending: object | null; inFlight: Promise<boolean> | null }): boolean {
  return track.pending !== null || track.inFlight !== null
}

function isOkStatus(status: DocumentSaveStatus): boolean {
  return status !== 'error' && status !== 'invalid'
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
  /** Waiting snapshot (flush() saves it now), the running save, and the outcome of the latest save. */
  const trackRef = useRef<SaveTracking<TSnapshot>>({ pending: null, inFlight: null, lastOk: isOkStatus(initialStatus) })

  const clearPendingSave = useCallback(() => {
    trackRef.current.pending = null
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
    (snapshot: TSnapshot) =>
      executeSave(snapshot, {
        save,
        shouldSave,
        onError,
        abortInFlightSave,
        abortControllerRef,
        invalidEpochRef,
        track: trackRef.current,
        setSaveStatus,
      }),
    [abortInFlightSave, onError, save, shouldSave],
  )

  const performAutoSave = useCallback(
    (snapshot: TSnapshot): Promise<boolean> => trackInFlight(trackRef.current, runSave(snapshot)),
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

      trackRef.current.pending = { snapshot }
      autoSaveTimeoutRef.current = setTimeout(() => {
        trackRef.current.pending = null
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
    const pending = trackRef.current.pending
    clearPendingSave()
    return settleFlush(pending, trackRef.current.inFlight, trackRef.current.lastOk, performAutoSave)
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
    trackRef.current.lastOk = true
    setSaveStatus('saved')
  }, [])

  /** Input is not saveable: drop any pending save and show "not saved" instead of a stale "saved". */
  const markInvalid = useCallback(() => {
    clearPendingSave()
    trackRef.current.lastOk = false
    invalidEpochRef.current += 1
    setSaveStatus('invalid')
  }, [clearPendingSave])

  return {
    saveStatus,
    triggerAutoSave,
    flush,
    /** Not memoized: only read from event handlers. */
    hasPendingSave: () => isSaveOutstanding(trackRef.current),
    clearPendingSave,
    abortInFlightSave,
    markIdle,
    markSaved,
    markInvalid,
  }
}
