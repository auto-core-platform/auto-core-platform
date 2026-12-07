import { toast } from 'sonner'

import { i18n } from '@/lib/i18n'

export const UNDO_TOAST_DURATION_MS = 6000

/**
 * Success toast with an "Open" action that runs `onOpen`. Used after create and
 * finalize flows so the user can jump straight to the record the flow produced.
 */
export function toastSuccessWithOpen(message: string, onOpen: () => void) {
  return toast.success(message, {
    action: { label: i18n.t('common:actions.open'), onClick: onOpen },
  })
}

/** Discoverability toast for a committed undo-eligible edit (ADR-0036 R3). */
export function toastSuccessWithUndo(
  message: string,
  undoLabel: string,
  onUndo: () => void,
  duration: number = UNDO_TOAST_DURATION_MS,
) {
  return toast.success(message, {
    duration,
    action: { label: undoLabel, onClick: onUndo },
  })
}
