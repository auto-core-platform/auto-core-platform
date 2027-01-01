import { useFinalizeInvoice } from '@/api/sales'
import { useCreateInvoiceFromOrder } from '@/api/sales-orders'
import type { IssueInvoice } from '@/components/checkout/checkout-types'
import { readIssuedInvoice } from '@/components/checkout/use-checkout'
import { existingInvoiceIdFromError } from '@/pages/sales/useInvoicePendingCreate'

/**
 * The existing two steps of a sales order invoice (draft, then final number). A repeat finds the invoice the
 * first try left behind, so an order never gets a second one.
 */
export function useIssueSalesOrderInvoice(
  orderId: string,
  draftId: string | null,
  payerReferenceOverrideReason?: string,
): IssueInvoice {
  const create = useCreateInvoiceFromOrder()
  const finalize = useFinalizeInvoice()

  const draft = async () => {
    try {
      return (await create.mutateAsync(orderId)).id
    } catch (error) {
      const existing = existingInvoiceIdFromError(error)
      if (!existing) throw error
      return existing
    }
  }

  // A refusal is thrown as it came: the dialog translates its wire code.
  return async (onDraft) => {
    const invoiceId = draftId ?? (await draft())
    onDraft(invoiceId)
    const current = await readIssuedInvoice(invoiceId)
    if (current.status !== 'DRAFT') return current
    await finalize.mutateAsync(payerReferenceOverrideReason ? { invoiceId, payerReferenceOverrideReason } : invoiceId)
    return readIssuedInvoice(invoiceId)
  }
}
