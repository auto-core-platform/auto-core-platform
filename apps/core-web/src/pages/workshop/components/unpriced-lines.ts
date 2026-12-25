import type { Invoice } from '@/api/types'
import type { GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'

/** AUT-4066: the billing lines at 0, before a draft exists or while it is checked. */
export function unpricedCheckoutLines(groups: GroupedCheckoutTask[]) {
  return groups.flatMap((group) =>
    group.lines
      .filter((line) => line.lineItem.unitPrice === 0)
      .map((line) => ({ key: line.rowKey, description: line.lineItem.description })),
  )
}

/** The lines at 0 of the invoice being issued; the automatic shop supplies line is not one of them. */
export function unpricedInvoiceLines(invoice: Invoice | null | undefined) {
  return (invoice?.items ?? [])
    .filter((item) => !item.is_shop_supplies && Number(item.unit_price) === 0)
    .map((item) => ({ key: item.id, description: item.description }))
}
