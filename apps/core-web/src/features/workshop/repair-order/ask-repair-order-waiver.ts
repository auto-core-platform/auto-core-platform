import { createElement, Fragment } from 'react'

import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'
import { getErrorCode } from '@/lib/error-utils'

function showInShell(element: ReturnType<typeof createElement>): void {
  requestEntityActionConfirm({ title: '', description: '', onConfirm: () => undefined, element })
}

/**
 * Asks for the reason to continue without a signed repair order; `onRecorded` repeats a refused step. The dialog is
 * loaded on demand, so it stays out of the startup bundle.
 */
export async function askRepairOrderWaiver(orderId: string, onRecorded?: () => void): Promise<void> {
  const { RepairOrderWaiverDialog } = await import('./RepairOrderWaiverDialog')
  const onClose = () => showInShell(createElement(Fragment))
  showInShell(createElement(RepairOrderWaiverDialog, { key: orderId, orderId, onClose, onRecorded }))
}

/** True when the server refused to start work for want of a repair order and the question is shown instead. */
export function askForRepairOrderWaiver(error: unknown, orderId: string, resume: () => void): boolean {
  if (getErrorCode(error) !== 'WORKSHOP_REPAIR_ORDER_REQUIRED') return false
  void askRepairOrderWaiver(orderId, resume)
  return true
}
