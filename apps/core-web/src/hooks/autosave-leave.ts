import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { toast } from 'sonner'
import { i18n } from '@/lib/i18n'
import { guardedNavigation } from '@/lib/navigation-guard'
import { getSaveErrorMessage } from '@/lib/save-error-message'

/** A change not sent yet, with the save function of the record it was made on. */
export type WaitingSave<TSnapshot> = { snapshot: TSnapshot; send: (snapshot: TSnapshot) => Promise<boolean> }

/** What would be lost if the page went away now. */
export type AutoSaveLeaveState<TSnapshot> = {
  pending: WaitingSave<TSnapshot> | null
  inFlight: Promise<boolean> | null
  /** The latest save failed. It is only reported on leave, never sent again: the data may have moved on. */
  failed: boolean
  /** The input is not saveable (markInvalid). */
  invalid: boolean
  /** The component is gone: a failure can only be reported with a link back. */
  left: boolean
  /** A newer snapshot waits behind the running save, so that save's failure is not the last word. */
  queued: boolean
  returnPath: string
}

export function currentPath(): string {
  return window.location.pathname + window.location.search
}

function hasUnsavedChanges<TSnapshot>(state: AutoSaveLeaveState<TSnapshot>): boolean {
  return Boolean(state.pending || state.inFlight || state.failed || state.invalid)
}

/** Stays until answered; the link reloads the page the change was made on. */
function showLeaveToast(title: string, returnPath: string, description?: string) {
  toast.error(title, {
    description,
    duration: Infinity,
    closeButton: true,
    action: {
      label: i18n.t('common:documentSave.leaveBack'),
      onClick: () => guardedNavigation(() => window.location.assign(returnPath)),
    },
  })
}

export function reportLeaveSaveError(error: unknown, returnPath: string) {
  showLeaveToast(i18n.t('common:documentSave.leaveError'), returnPath, getSaveErrorMessage(error))
}

/** Sends the waiting change after a running save, or says what was not saved. */
function saveOnLeaving<TSnapshot>(state: AutoSaveLeaveState<TSnapshot>) {
  if (state.invalid) showLeaveToast(i18n.t('common:documentSave.leaveInvalid'), state.returnPath)

  const waiting = state.pending
  state.pending = null
  if (!waiting) {
    if (state.failed) showLeaveToast(i18n.t('common:documentSave.leaveError'), state.returnPath)
    return
  }

  if (!state.inFlight) {
    void waiting.send(waiting.snapshot)
    return
  }
  state.queued = true
  void state.inFlight.then(() => {
    state.queued = false
    return waiting.send(waiting.snapshot)
  })
}

type LeaveOptions = {
  enabled: boolean
  saveOnLeave: boolean
  stopTimer: () => void
  abortInFlightSave: () => void
}

/** Warns before the tab closes on unsaved input, and saves or reports it when the component goes away. */
export function useSaveOnLeaving<TSnapshot>(
  stateRef: RefObject<AutoSaveLeaveState<TSnapshot>>,
  options: LeaveOptions,
) {
  const latestRef = useRef(options)
  useEffect(() => {
    latestRef.current = options
  })

  useEffect(() => {
    const state = stateRef.current
    state.left = false
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      // Where the hook does not save on leave, the component guards tab close itself.
      if (!latestRef.current.saveOnLeave || !hasUnsavedChanges(state)) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', warnBeforeUnload)
      const latest = latestRef.current
      latest.stopTimer()
      // A running save is left to finish: aborting it would lose the change just as silently.
      if (latest.saveOnLeave && latest.enabled) {
        state.left = true
        saveOnLeaving(state)
      } else {
        state.pending = null
        latest.abortInFlightSave()
      }
    }
  }, [stateRef])
}

/** Forgets what would be saved or reported on leave. */
export function discardUnsaved<TSnapshot>(state: AutoSaveLeaveState<TSnapshot>) {
  state.failed = false
  state.invalid = false
}

/** The change that is waiting to be sent: its debounce timer, holding it and dropping it. */
export function useWaitingSave<TSnapshot>(
  stateRef: RefObject<AutoSaveLeaveState<TSnapshot>>,
  enabled: boolean,
  send: WaitingSave<TSnapshot>['send'],
) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const cancelWaitingSave = useCallback(() => {
    stateRef.current.pending = null
    stopTimer()
  }, [stateRef, stopTimer])

  /** Drops the change for good (discard, delete, finalize): nothing is saved or reported later. */
  const clearPendingSave = useCallback(() => {
    cancelWaitingSave()
    discardUnsaved(stateRef.current)
  }, [cancelWaitingSave, stateRef])

  /** Makes `snapshot` the waiting change, replacing any earlier one. */
  const holdSave = useCallback(
    (snapshot: TSnapshot) => {
      if (!enabled) return
      clearPendingSave()
      stateRef.current.pending = { snapshot, send }
      stateRef.current.returnPath = currentPath()
    },
    [clearPendingSave, enabled, send, stateRef],
  )

  /**
   * Part of the input is not saveable while the rest still saves: warn on leave like `markInvalid`, but keep the
   * waiting save. Every `triggerAutoSave` resets it, so call it again after each change.
   */
  const setUnsaveableInput = useCallback(
    (unsaveable: boolean) => {
      stateRef.current.invalid = unsaveable
      stateRef.current.returnPath = currentPath()
    },
    [stateRef],
  )

  return { timerRef, stopTimer, cancelWaitingSave, clearPendingSave, holdSave, setUnsaveableInput }
}
