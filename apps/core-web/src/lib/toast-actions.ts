import { toast } from 'sonner'

import { i18n } from '@/lib/i18n'

export const UNDO_TOAST_DURATION_MS = 6000

/**
 * Success toast with an "Open" action that runs `onOpen`. Used after create
 * flows so the user can jump straight to the record the flow produced.
 */
export function toastSuccessWithOpen(message: string, onOpen: () => void, duration?: number) {
  return toast.success(message, {
    duration,
    action: { label: i18n.t('common:actions.open'), onClick: onOpen },
  })
}

/**
 * Success toast with "Open" and a second next-step action (e.g. start a service order on the new record).
 * Both actions are real buttons: sonner renders the second one as the toast's cancel button.
 */
export function toastSuccessWithOpenAnd(
  message: string,
  onOpen: () => void,
  next: { label: string; onClick: () => void },
  duration?: number,
) {
  return toast.success(message, {
    duration,
    action: { label: i18n.t('common:actions.open'), onClick: onOpen },
    cancel: { label: next.label, onClick: next.onClick },
  })
}

/** Warning about a committed change that can still be taken back; without `undo` it is a plain warning. */
export function toastWarningWithUndo(message: string, undo?: { label: string; onClick: () => void }, description?: string) {
  const options = {
    ...(undo && { duration: UNDO_TOAST_DURATION_MS, action: undo }),
    ...(description && { description }),
  }
  return Object.keys(options).length > 0 ? toast.warning(message, options) : toast.warning(message)
}

/** Discoverability toast for a committed undo-eligible edit (ADR-0036 R3). */
export function toastSuccessWithUndo(
  message: string,
  undoLabel: string,
  onUndo: () => void,
  duration: number = UNDO_TOAST_DURATION_MS,
  /** Runs once the toast is gone, however it closed (timeout, dismissed, or Undo clicked). */
  onClose?: () => void,
  /** Second line under the message. */
  description?: string,
) {
  return toast.success(message, {
    description,
    duration,
    action: { label: undoLabel, onClick: onUndo },
    onDismiss: onClose,
    onAutoClose: onClose,
  })
}
