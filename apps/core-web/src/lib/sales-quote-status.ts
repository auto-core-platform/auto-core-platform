import type { SalesOrder } from '@/api/types'

/**
 * A parts quote (open or rejected): a price promise, not yet an order (AUT-3370). Kept free of date helpers,
 * because the action predicates load with the app's startup bundle.
 */
export function isSalesQuoteStatus(status: SalesOrder['status']): boolean {
  return status === 'QUOTE' || status === 'QUOTE_REJECTED'
}
