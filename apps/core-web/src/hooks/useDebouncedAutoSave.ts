import { i18n } from '@/lib/i18n'
import { useCallback, useRef, useState } from 'react'
import { toast } from 'sonner'
import { isAbortError } from '@/lib/error-utils'
import { getSaveErrorMessage } from '@/lib/save-error-message'
import {
  currentPath,
  discardUnsaved,
  reportLeaveSaveError,
  useSaveOnLeaving,
  useWaitingSave,
  type AutoSaveLeaveState,
} from './autosave-leave'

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
  /**
   * Save what is still waiting when the component goes away (AUT-3322). Switch off only where the
   * component saves on leave itself, or where saving does more than store the input (create + navigate).
   */
  saveOnLeave?: boolean
}

type SaveTracking<TSnapshot> = AutoSaveLeaveState<TSnapshot> & { lastOk: boolean }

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
  track: SaveTracking<TSnapshot>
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
    ctx.track.failed = true
    ctx.setSaveStatus('error')
    reportFailedSave(outcome.error, ctx.track, ctx.onError)
  }
  if (outcome.kind === 'saved') {
    ctx.track.lastOk = true
    ctx.track.failed = false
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

/** After leaving, the page's own handlers have nowhere to show the error: a toast with a link back does. */
function reportFailedSave<TSnapshot>(error: unknown, track: SaveTracking<TSnapshot>, onError?: (error: unknown) => void) {
  if (!track.left) {
    reportSaveError(error, onError)
    return
  }
  if (!track.queued) reportLeaveSaveError(error, track.returnPath)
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
  saveOnLeave = true,
}: UseDebouncedAutoSaveOptions<TSnapshot>) {
  const [saveStatus, setSaveStatus] = useState<DocumentSaveStatus>(initialStatus)
  const abortControllerRef = useRef<AbortController | null>(null)
  /** Bumped by markInvalid; a save that was already running must not report "saved" over it. */
  const invalidEpochRef = useRef(0)
  /** Waiting snapshot (flush() saves it now), the running save, and what is unsaved on leave. */
  const trackRef = useRef<SaveTracking<TSnapshot>>({
    pending: null,
    inFlight: null,
    failed: false,
    invalid: false,
    left: false,
    queued: false,
    returnPath: '',
    lastOk: isOkStatus(initialStatus),
  })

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

  const { timerRef, stopTimer, cancelWaitingSave, clearPendingSave, holdSave } = useWaitingSave(
    trackRef,
    enabled,
    performAutoSave,
  )

  const triggerAutoSave = useCallback(
    (
      snapshot: TSnapshot,
      options?: DebouncedAutoSaveTriggerOptions,
    ): Promise<void> => {
      if (!enabled) return Promise.resolve()

      holdSave(snapshot)

      if (options?.immediate) {
        trackRef.current.pending = null
        return performAutoSave(snapshot).then(() => undefined)
      }

      timerRef.current = setTimeout(() => {
        trackRef.current.pending = null
        timerRef.current = null
        void performAutoSave(snapshot)
      }, debounceMs)
      return Promise.resolve()
    },
    [debounceMs, enabled, holdSave, performAutoSave, timerRef],
  )

  /**
   * Saves a waiting change now and waits for a running save.
   * Resolves `false` when the last save failed or the input is not saveable.
   */
  const flush = useCallback(async (): Promise<boolean> => {
    const pending = trackRef.current.pending
    cancelWaitingSave()
    return settleFlush(pending, trackRef.current.inFlight, trackRef.current.lastOk, performAutoSave)
  }, [cancelWaitingSave, performAutoSave])

  useSaveOnLeaving(trackRef, {
    enabled,
    saveOnLeave,
    stopTimer,
    abortInFlightSave,
  })

  /**
   * For a save that stores the same data another way: call before it, and run the result once it succeeded.
   * The change that was waiting or had failed by then is stored, so it is neither sent nor reported later.
   */
  const coverUnsaved = useCallback(() => {
    const covered = trackRef.current.pending
    return () => {
      const track = trackRef.current
      if (covered && track.pending === covered) cancelWaitingSave()
      if (track.failed) {
        track.failed = false
        track.lastOk = true
        setSaveStatus('saved')
      }
    }
  }, [cancelWaitingSave])

  const markIdle = useCallback(() => {
    trackRef.current.invalid = false
    setSaveStatus('idle')
  }, [])

  const markSaved = useCallback(() => {
    trackRef.current.lastOk = true
    discardUnsaved(trackRef.current)
    setSaveStatus('saved')
  }, [])

  /** Input is not saveable: drop any pending save and show "not saved" instead of a stale "saved". */
  const markInvalid = useCallback(() => {
    clearPendingSave()
    trackRef.current.lastOk = false
    trackRef.current.invalid = true
    trackRef.current.returnPath = currentPath()
    invalidEpochRef.current += 1
    setSaveStatus('invalid')
  }, [clearPendingSave])

  /**
   * Part of the input is not saveable while the rest still saves: warn on leave like `markInvalid`, but keep the
   * waiting save. Every `triggerAutoSave` resets it, so call it again after each change.
   */
  const setUnsaveableInput = useCallback((unsaveable: boolean) => {
    trackRef.current.invalid = unsaveable
    if (unsaveable) trackRef.current.returnPath = currentPath()
  }, [])

  return {
    saveStatus,
    setUnsaveableInput,
    triggerAutoSave,
    holdSave,
    coverUnsaved,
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
