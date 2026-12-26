import { useMemo } from 'react'
import { useUnbilledReceipts } from '@/api/usePurchaseInvoices'
import { groupReceiptSummaries } from '../bill-utils'
import { useLegalEntityChoice } from '../legal-entity-choice'

/** The vendor's open receipts of the bill's company, grouped by order and filtered by order or delivery note number. */
export function useBillReceipts(vendorId: string, billId: string | undefined, receiptFilter: string) {
  // A saved bill has its own company on the server; a new one asks for the picked company (AUT-4592).
  const legalEntityChoice = useLegalEntityChoice()
  const {
    data: unbilledItems = [],
    isLoading: isUnbilledLoading,
    isSuccess: isUnbilledLoaded,
  } = useUnbilledReceipts(vendorId || undefined, billId, {
    legalEntityId: billId ? undefined : legalEntityChoice || undefined,
  })
  const receiptSummaries = useMemo(() => groupReceiptSummaries(unbilledItems), [unbilledItems])
  const filteredReceiptSummaries = useMemo(() => {
    const query = receiptFilter.trim().toLowerCase()
    if (!query) return receiptSummaries
    return receiptSummaries.filter((receipt) =>
      [receipt.number, ...receipt.deliveryNoteNumbers].some((value) => value.toLowerCase().includes(query)),
    )
  }, [receiptFilter, receiptSummaries])

  return { unbilledItems, isUnbilledLoading, isUnbilledLoaded, receiptSummaries, filteredReceiptSummaries }
}
