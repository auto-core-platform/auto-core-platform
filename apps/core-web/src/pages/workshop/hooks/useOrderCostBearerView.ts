import { useAccess } from '@/access/use-access'
import { useOrderCostBearers } from '@/api/order-cost-bearers'
import type { Invoice, WorkshopOrder } from '@/api/types'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import {
  costBearerSignature,
  customerTotals,
  hasOtherCostBearers,
  isSplitSummary,
  pendingCustomerDiscount,
  type CostBearerView,
} from '../components/cost-bearer-view'
import type { DiscountState, useWorkshopCalculations } from './useWorkshopCalculations'

type Calculations = ReturnType<typeof useWorkshopCalculations>

/** AUT-4047: null while the order has only the customer as payer; then the billing area is unchanged. */
export function useOrderCostBearerView(params: {
  order: WorkshopOrder | undefined
  invoice: Invoice | null | undefined
  calculations: Calculations
  overrides: Record<string, DiscountState>
}): CostBearerView | null {
  const { order, invoice, calculations, overrides } = params
  const canRead = canOpenBackOfficeDetail(useAccess())
  const needed = Boolean(order) && canRead && hasOtherCostBearers(order!)
  const query = useOrderCostBearers(order?.id ?? '', needed ? costBearerSignature(order!, invoice) : '', needed)
  if (!needed) return null
  if (query.isError) return { status: 'error', retry: () => void query.refetch() }
  if (!query.data) return { status: 'loading' }
  if (!isSplitSummary(query.data)) return null
  // An issued invoice is frozen: typed discounts no longer reach it.
  const frozen = Boolean(invoice) && invoice!.status !== 'DRAFT'
  const pending = frozen
    ? { net: 0, tax: 0 }
    : pendingCustomerDiscount({
        rows: calculations.checkoutLineRows,
        tasks: calculations.tasks,
        overrides,
        seed: calculations.discountSeedFromInvoice,
        invoice,
      })
  return { status: 'ready', summary: query.data, customer: customerTotals(query.data, pending) }
}
