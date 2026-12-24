import { useWorkshopBillingPreview } from '@/api/workshop-billing-preview'
import type { Invoice, WorkshopOrder, WorkshopTask } from '@/api/types'
import { billingLinesSignature, resolveCheckoutBilling } from '../components/checkout-billing'
import { useOrderCostBearerView } from './useOrderCostBearerView'
import type { DiscountState, useWorkshopCalculations } from './useWorkshopCalculations'

/** The checkout's amounts, including what only the server knows: shop supplies (AUT-4048) and cost bearers. */
export function useCheckoutBilling({
  order,
  taskLineItemOverrides,
  calculations,
  invoice,
  lineDiscountOverrides,
}: {
  order: WorkshopOrder | undefined
  taskLineItemOverrides: Record<string, WorkshopTask['lineItems']>
  calculations: ReturnType<typeof useWorkshopCalculations>
  invoice: Invoice | null | undefined
  lineDiscountOverrides: Record<string, DiscountState>
}) {
  const costBearers = useOrderCostBearerView({ order, invoice, calculations, overrides: lineDiscountOverrides })
  const preview = useWorkshopBillingPreview(
    order?.id ?? '',
    billingLinesSignature(order?.tasks, Object.keys(taskLineItemOverrides).length),
    !!order && order.status !== 'CANCELLED' && (!invoice || invoice.status === 'DRAFT'),
  )
  return {
    ...resolveCheckoutBilling({
      order: {
        subtotal: calculations.checkoutSubtotal,
        discountTotal: calculations.checkoutDiscountTotal,
        net: calculations.checkoutNetTotal,
        tax: calculations.checkoutTaxTotal,
        gross: calculations.checkoutGrossTotal,
      },
      lines: calculations.checkoutLineSummaries,
      invoice,
      preview: preview.data?.shop_supplies,
      hasUnsavedDiscounts: Object.keys(lineDiscountOverrides).length > 0,
    }),
    costBearers,
    /** A draft carries its own surcharge, so a failed preview only matters before it exists. */
    previewError: preview.isError && !invoice,
    retryPreview: () => void preview.refetch(),
  }
}
