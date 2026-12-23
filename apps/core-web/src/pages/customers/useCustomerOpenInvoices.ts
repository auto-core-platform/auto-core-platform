import { useEffect, useMemo } from 'react'
import { useAccess } from '@/access/use-access'
import { useCustomerReceivablesSummary, useReceivableInvoices, type ReceivableRow, type ReceivablesSort } from '@/api/receivables'
import { canReadReceivables } from '@/lib/receivables-access'

const DEFAULT_SORT: ReceivablesSort = {}

export type CustomerOpenInvoices = {
  /** `hidden` without the finance permission: nothing is requested then. */
  state: 'hidden' | 'loading' | 'error' | 'ready'
  items: ReceivableRow[]
  /** The same figures as the header badge. */
  totals: { open: number; overdue: number } | null
  retry: () => void
}

/** All open items of one customer and their totals, from the receivables ledger. */
export function useCustomerOpenInvoices(customerId: string): CustomerOpenInvoices {
  const allowed = canReadReceivables(useAccess())
  const filter = useMemo(() => ({ customerId }), [customerId])
  const { query, rows } = useReceivableInvoices(filter, DEFAULT_SORT, allowed)
  const summary = useCustomerReceivablesSummary(customerId, allowed)
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = query

  // "Open only" and the order need every open item, not just the first page.
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage()
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage])

  const retry = () => {
    void query.refetch()
    void summary.refetch()
  }
  const hidden = { state: 'hidden' as const, items: [], totals: null, retry }
  if (!allowed) return hidden
  if (isError || summary.isError) return { ...hidden, state: 'error' }
  if (query.isPending || hasNextPage || !summary.data) return { ...hidden, state: 'loading' }
  return {
    state: 'ready',
    items: rows,
    totals: { open: Number(summary.data.totalOutstanding), overdue: Number(summary.data.totalOverdue) },
    retry,
  }
}
