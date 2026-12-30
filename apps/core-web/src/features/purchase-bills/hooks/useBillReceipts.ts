import { useMemo } from 'react'
import type { UnbilledReceiptItem } from '@/api/types'
import { useUnbilledReceipts } from '@/api/usePurchaseInvoices'
import { groupReceiptSummaries } from '../bill-utils'
import { deliveryOffer } from '../delivered-until'
import { useLegalEntityChoice } from '../legal-entity-choice'
import type { BillLine, ReceiptSummary } from '../types'

/**
 * The vendor's open receipts of the bill's company, grouped by order and filtered by order or delivery note number.
 * With a day the entries hold only what arrived up to it.
 */
export function useBillReceipts(vendorId: string, billId: string | undefined, receiptFilter: string, deliveredUntil = '') {
  // A saved bill has its own company on the server; a new one asks for the picked company (AUT-4592).
  const legalEntityChoice = useLegalEntityChoice()
  const {
    data: unbilledItems = [],
    isLoading: isUnbilledLoading,
    isSuccess: isUnbilledLoaded,
  } = useUnbilledReceipts(vendorId || undefined, billId, {
    legalEntityId: billId ? undefined : legalEntityChoice || undefined,
  })
  const receiptSummaries = useMemo(() => groupReceiptSummaries(unbilledItems, deliveredUntil), [unbilledItems, deliveredUntil])
  const filteredReceiptSummaries = useMemo(() => {
    const query = receiptFilter.trim().toLowerCase()
    if (!query) return receiptSummaries
    return receiptSummaries.filter((receipt) =>
      [receipt.number, ...receipt.deliveryNoteNumbers].some((value) => value.toLowerCase().includes(query)),
    )
  }, [receiptFilter, receiptSummaries])

  return { unbilledItems, isUnbilledLoading, isUnbilledLoaded, receiptSummaries, filteredReceiptSummaries }
}

/** The entries the picker shows and what "take all" would add of them (AUT-4880). */
export function useReceiptPicker(params: {
  unbilledItems: UnbilledReceiptItem[]
  filteredReceiptSummaries: ReceiptSummary[]
  deliveredUntil: string
  lines: BillLine[]
}) {
  const { unbilledItems, filteredReceiptSummaries, deliveredUntil, lines } = params
  // An order that is on the bill stays, so it can be taken off again.
  const shownReceipts = useMemo(() => {
    const onBill = new Set(lines.map((line) => line.receiptId))
    return filteredReceiptSummaries.filter((receipt) => receipt.hasOffer || onBill.has(receipt.id))
  }, [filteredReceiptSummaries, lines])
  const openDeliveries = useMemo(() => {
    const shown = new Set(shownReceipts.map((receipt) => receipt.id))
    const billed = new Set(lines.map((line) => line.purchaseOrderItemId))
    return unbilledItems.filter(
      (item) =>
        shown.has(item.purchaseOrderId) &&
        !billed.has(item.purchaseOrderItemId) &&
        deliveryOffer(item, deliveredUntil).dated > 0,
    )
  }, [unbilledItems, shownReceipts, deliveredUntil, lines])
  return { shownReceipts, openDeliveries }
}
