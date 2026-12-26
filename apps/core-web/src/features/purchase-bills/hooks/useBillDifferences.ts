import { useQuery } from '@tanstack/react-query'
import { purchaseInvoiceDetailQueryOptions } from '@/api/usePurchaseInvoices'

const billDifferenceKeys = {
  detail: (invoiceId: string | undefined) => ['purchase-bill-differences', invoiceId] as const,
}

/**
 * AUT-4594: what the saved draft still has to decide, read when the post dialog opens. Waiting saves go first, so the
 * server judges what is on screen. Its own key: the save it waits for must not restart it.
 */
export function useBillDifferences(invoiceId: string | undefined, open: boolean, flush: () => Promise<boolean>) {
  return useQuery({
    queryKey: billDifferenceKeys.detail(invoiceId),
    enabled: open && Boolean(invoiceId),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    queryFn: async () => {
      await flush()
      return (await purchaseInvoiceDetailQueryOptions(invoiceId ?? '').queryFn()).differences ?? []
    },
  })
}
