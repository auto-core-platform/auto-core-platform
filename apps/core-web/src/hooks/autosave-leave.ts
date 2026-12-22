import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { toast } from 'sonner'
import { i18n } from '@/lib/i18n'
import { guardedNavigation } from '@/lib/navigation-guard'
import { getSaveErrorMessage } from '@/lib/save-error-message'

/** What would be lost if the page went away now. */
export type AutoSaveLeaveState<TSnapshot> = {
  pending: { snapshot: TSnapshot } | null
  inFlight: Promise<boolean> | null
  /** The latest save failed; it is tried once more on leave. */
  failed: { snapshot: TSnapshot } | null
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

/** Sends what is still unsaved after a running save, or says that invalid input was not saved. */
function saveOnLeaving<TSnapshot>(
  state: AutoSaveLeaveState<TSnapshot>,
  save: (snapshot: TSnapshot) => Promise<boolean>,
) {
  if (state.invalid) showLeaveToast(i18n.t('common:documentSave.leaveInvalid'), state.returnPath)

  const unsaved = state.pending ?? state.failed
  state.pending = null
  if (!unsaved) return

  if (!state.inFlight) {
    void save(unsaved.snapshot)
    return
  }
  state.queued = true
  void state.inFlight.then(() => {
    state.queued = false
    return save(unsaved.snapshot)
  })
}

type LeaveOptions<TSnapshot> = {
  enabled: boolean
  saveOnLeave: boolean
  save: (snapshot: TSnapshot) => Promise<boolean>
  stopTimer: () => void
  abortInFlightSave: () => void
}

/** Warns before the tab closes on unsaved input, and saves or reports it when the component goes away. */
export function useSaveOnLeaving<TSnapshot>(
  stateRef: RefObject<AutoSaveLeaveState<TSnapshot>>,
  options: LeaveOptions<TSnapshot>,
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
        saveOnLeaving(state, latest.save)
      } else {
        state.pending = null
        latest.abortInFlightSave()
      }
    }
  }, [stateRef])
}

/** Forgets what would be saved or reported on leave. */
export function discardUnsaved<TSnapshot>(state: AutoSaveLeaveState<TSnapshot>) {
  state.failed = null
  state.invalid = false
}

/** The change that is waiting to be sent: its debounce timer, holding it and dropping it. */
export function useWaitingSave<TSnapshot>(stateRef: RefObject<AutoSaveLeaveState<TSnapshot>>, enabled: boolean) {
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
      stateRef.current.pending = { snapshot }
      stateRef.current.returnPath = currentPath()
    },
    [clearPendingSave, enabled, stateRef],
  )

  return { timerRef, stopTimer, cancelWaitingSave, clearPendingSave, holdSave }
}
