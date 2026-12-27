import type { QueryClient } from '@tanstack/react-query'
import {
  CREDIT_NOTES_ROOT,
  DOWN_PAYMENTS_ROOT,
  INVOICES_ROOT,
  RECEIVABLES_ROOT,
} from '@/features/realtime/realtime-query-roots'
import { refreshInfiniteLists } from '@/lib/infinite-list-query'

/**
 * Call after every payment, reversal and credit note (AUT-4203). The rows are `staleTime: 'static'`, so an
 * invalidation alone never reloads them: unmounted queries are dropped and mounted lists are read again.
 * Own module: the booking hooks must not pull the receivables lists into their chunks (startup bundle budget).
 */
export function refreshReceivables(client: QueryClient): void {
  client.removeQueries({ queryKey: RECEIVABLES_ROOT, type: 'inactive' })
  void client.invalidateQueries({ queryKey: RECEIVABLES_ROOT })
  void refreshInfiniteLists(client, RECEIVABLES_ROOT)
}

/** Call after a sale or sales order is cancelled: the server credits its down payment invoices with it (AUT-4689). */
export function refreshAfterOrderCancel(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: DOWN_PAYMENTS_ROOT })
  void client.invalidateQueries({ queryKey: CREDIT_NOTES_ROOT })
  void client.invalidateQueries({ queryKey: INVOICES_ROOT })
  refreshReceivables(client)
}
