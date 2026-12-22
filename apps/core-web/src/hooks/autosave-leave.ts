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

export function hasUnsavedChanges<TSnapshot>(state: AutoSaveLeaveState<TSnapshot>): boolean {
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
export function saveOnLeaving<TSnapshot>(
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
