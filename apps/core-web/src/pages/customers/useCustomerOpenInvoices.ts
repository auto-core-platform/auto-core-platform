import { useAccess } from '@/access/use-access'
import { useCustomerOpenReceivables, useCustomerReceivablesSummary, type ReceivableRow } from '@/api/receivables'
import { canReadReceivables } from '@/lib/receivables-access'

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
  const list = useCustomerOpenReceivables(customerId, allowed)
  const summary = useCustomerReceivablesSummary(customerId, allowed, 'always')

  const retry = () => {
    void list.refetch()
    void summary.refetch()
  }
  const hidden = { state: 'hidden' as const, items: [], totals: null, retry }
  if (!allowed) return hidden
  if (list.isError || summary.isError) return { ...hidden, state: 'error' }
  if (!list.data || !summary.data) return { ...hidden, state: 'loading' }
  return {
    state: 'ready',
    items: list.data,
    totals: { open: Number(summary.data.totalOutstanding), overdue: Number(summary.data.totalOverdue) },
    retry,
  }
}
