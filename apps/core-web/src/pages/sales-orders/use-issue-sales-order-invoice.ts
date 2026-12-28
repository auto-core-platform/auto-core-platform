import { useTranslation } from 'react-i18next'
import { useFinalizeInvoice } from '@/api/sales'
import { useCreateInvoiceFromOrder } from '@/api/sales-orders'
import type { IssueInvoice } from '@/components/checkout/checkout-types'
import { readIssuedInvoice } from '@/components/checkout/use-checkout'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { existingInvoiceIdFromError } from '@/pages/sales/useInvoicePendingCreate'

/**
 * The existing two steps of a sales order invoice (draft, then final number). A repeat finds the invoice the
 * first try left behind, so an order never gets a second one.
 */
export function useIssueSalesOrderInvoice(orderId: string, draftId: string | null): IssueInvoice {
  const { t } = useTranslation('sales')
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

  return async (onDraft) => {
    try {
      const invoiceId = draftId ?? (await draft())
      onDraft(invoiceId)
      const current = await readIssuedInvoice(invoiceId)
      if (current.status !== 'DRAFT') return current
      await finalize.mutateAsync(invoiceId)
      return await readIssuedInvoice(invoiceId)
    } catch (error) {
      throw new Error(translateSalesApiError(t, error, 'errors.generic'), { cause: error })
    }
  }
}
