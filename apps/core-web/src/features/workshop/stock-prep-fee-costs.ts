import { createElement, Fragment } from 'react'
import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'
import StockPrepFeeCostDialog from './StockPrepFeeCostDialog'

// Only the pages and palettes that finish orders import this file, so the dialog stays out of the startup bundle.
function showInShell(element: ReturnType<typeof createElement>): void {
  requestEntityActionConfirm({ title: '', description: '', onConfirm: () => undefined, element })
}

/** AUT-4682: asks for the missing fee line costs in the app shell; `onSaved` repeats the refused step. */
export function askStockPrepFeeCosts(orderId: string, onSaved: () => void): void {
  const onClose = () => showInShell(createElement(Fragment))
  showInShell(createElement(StockPrepFeeCostDialog, { orderId, onClose, onSaved }))
}
