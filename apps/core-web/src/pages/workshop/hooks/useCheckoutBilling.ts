import { useTaxFreeTotals } from '@/components/tax-case/tax-free-totals'
import { useWorkshopBillingPreview } from '@/api/workshop-billing-preview'
import type { Invoice, WorkshopOrder, WorkshopTask } from '@/api/types'
import { billingLinesSignature, resolveCheckoutBilling } from '../components/checkout-billing'
import { useOrderCostBearerView } from './useOrderCostBearerView'
import { unsavedDiscountUpdates, type CheckoutRows } from './checkout-discount-save'
import type { DiscountState, useWorkshopCalculations } from './useWorkshopCalculations'

/**
 * A typed discount the draft does not have yet. With an invoice discount (AUT-4064) only the server's totals
 * hold it, so a saved line discount must not switch back to adding up the lines.
 */
function hasUnsavedDiscounts(
  invoice: Invoice | null | undefined,
  overrides: Record<string, DiscountState>,
  rows: CheckoutRows,
): boolean {
  if (!invoice?.global_discount_type) return Object.keys(overrides).length > 0
  return unsavedDiscountUpdates(overrides, rows, invoice.items).length > 0
}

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
  const billing = resolveCheckoutBilling({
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
      hasUnsavedDiscounts: hasUnsavedDiscounts(invoice, lineDiscountOverrides, calculations.checkoutLineRowByRowKey),
    })
  // AUT-3330: the draft of a tax-free case is issued without VAT.
  const shown = useTaxFreeTotals(invoice, billing, billing.net)
  return {
    ...shown,
    costBearers,
    /** A draft carries its own surcharge, so a failed preview only matters before it exists. */
    previewError: preview.isError && !invoice,
    retryPreview: () => void preview.refetch(),
  }
}
