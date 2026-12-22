import { i18n } from '@/lib/i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { isAbortError } from '@/lib/error-utils'
import { getSaveErrorMessage } from '@/lib/save-error-message'
import {
  currentPath,
  hasUnsavedChanges,
  reportLeaveSaveError,
  saveOnLeaving,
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
    ctx.track.failed = { snapshot }
    ctx.setSaveStatus('error')
    reportFailedSave(outcome.error, ctx.track, ctx.onError)
  }
  if (outcome.kind === 'saved') {
    ctx.track.lastOk = true
    ctx.track.failed = null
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

/** Forgets what would be saved or reported on leave. */
function discardUnsaved<TSnapshot>(track: SaveTracking<TSnapshot>) {
  track.failed = null
  track.invalid = false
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
  const autoSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  /** Bumped by markInvalid; a save that was already running must not report "saved" over it. */
  const invalidEpochRef = useRef(0)
  /** Waiting snapshot (flush() saves it now), the running save, and what is unsaved on leave. */
  const trackRef = useRef<SaveTracking<TSnapshot>>({
    pending: null,
    inFlight: null,
    failed: null,
    invalid: false,
    left: false,
    queued: false,
    returnPath: '',
    lastOk: isOkStatus(initialStatus),
  })

  const cancelWaitingSave = useCallback(() => {
    trackRef.current.pending = null
    if (autoSaveTimeoutRef.current) {
      clearTimeout(autoSaveTimeoutRef.current)
      autoSaveTimeoutRef.current = null
    }
  }, [])

  /** Drops the change for good (discard, delete, finalize): nothing is saved or reported later. */
  const clearPendingSave = useCallback(() => {
    cancelWaitingSave()
    discardUnsaved(trackRef.current)
  }, [cancelWaitingSave])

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

  /** Makes `snapshot` the waiting change, replacing any earlier one. */
  const holdSave = useCallback(
    (snapshot: TSnapshot) => {
      if (!enabled) return
      clearPendingSave()
      trackRef.current.pending = { snapshot }
      trackRef.current.returnPath = currentPath()
    },
    [clearPendingSave, enabled],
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

      autoSaveTimeoutRef.current = setTimeout(() => {
        trackRef.current.pending = null
        autoSaveTimeoutRef.current = null
        void performAutoSave(snapshot)
      }, debounceMs)
      return Promise.resolve()
    },
    [debounceMs, enabled, holdSave, performAutoSave],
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

  const leaveRef = useRef({ enabled, saveOnLeave, performAutoSave })
  useEffect(() => {
    leaveRef.current = { enabled, saveOnLeave, performAutoSave }
  })

  useEffect(() => {
    const track = trackRef.current
    track.left = false
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      // Where the hook does not save on leave, the component guards tab close itself.
      if (!leaveRef.current.saveOnLeave || !hasUnsavedChanges(track)) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', warnBeforeUnload)
      const latest = leaveRef.current
      // A running save is left to finish: aborting it would lose the change just as silently.
      if (latest.saveOnLeave && latest.enabled) {
        if (autoSaveTimeoutRef.current) clearTimeout(autoSaveTimeoutRef.current)
        track.left = true
        saveOnLeaving(track, latest.performAutoSave)
      } else {
        cancelWaitingSave()
        abortInFlightSave()
      }
    }
  }, [abortInFlightSave, cancelWaitingSave])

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

  return {
    saveStatus,
    triggerAutoSave,
    holdSave,
    flush,
    clearPendingSave,
    abortInFlightSave,
    markIdle,
    markSaved,
    markInvalid,
  }
}
