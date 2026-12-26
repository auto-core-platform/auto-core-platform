import { createElement, Fragment, lazy, Suspense } from 'react'
import { normalizeApiError } from '@/api/api-error'
import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'

const StockPrepFeeCostDialog = lazy(() => import('./StockPrepFeeCostDialog'))

/** AUT-4682: finishing was refused because a fee line of a preparation order has no cost. */
export function isFeeCostMissing(error: unknown): boolean {
  return normalizeApiError(error)?.code === 'WORKSHOP_STOCK_PREP_FEE_COST_MISSING'
}

function showInShell(element: ReturnType<typeof createElement>): void {
  requestEntityActionConfirm({ title: '', description: '', onConfirm: () => undefined, element })
}

/** Asks for the missing costs in the app shell; `onSaved` repeats the refused step. */
export function askStockPrepFeeCosts(orderId: string, onSaved: () => void): void {
  const onClose = () => showInShell(createElement(Fragment))
  showInShell(
    createElement(
      Suspense,
      { fallback: null },
      createElement(StockPrepFeeCostDialog, { orderId, onClose, onSaved }),
    ),
  )
}
