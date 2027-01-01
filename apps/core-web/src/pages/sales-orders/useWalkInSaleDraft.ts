import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useWalkInSale, type WalkInSale } from '@/api/sales-orders'
import type { Customer } from '@/api/types'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/utils'
import { summarizeTax } from './sales-order-tax'
import { linkedLinesOf, type CoreOrder } from './sales-order-core-lines'
import { lineNetAmount, type SalesOrderForm } from './sales-order-form'

/** True while the order is above the limit; net alone decides as long as a line has no VAT rate yet. */
export function isAboveWalkInLimit(items: SalesOrderForm['items'], limitGross: string, order?: CoreOrder): boolean {
  const summary = summarizeTax([
    ...items.map((item) => ({ net: lineNetAmount(item), rate: item?.tax_rate })),
    // Deposit and core charge count as part of the sale (AUT-4908).
    ...linkedLinesOf(order, items).map((line) => ({ net: Number(line.total), rate: Number(line.tax_rate) })),
  ])
  return (summary.complete ? summary.gross : summary.net) > Number(limitGross)
}

/**
 * The "Laufkundschaft" switch of the new-order page: on, the order goes to the walk-in customer; above the limit
 * the page asks for a customer with name and address.
 */
export function useWalkInSaleDraft(
  items: SalesOrderForm['items'],
  choose: (customer: Customer | null, onCancel?: () => void) => void,
  order?: CoreOrder,
) {
  const { t } = useTranslation('sales')
  const { mutateAsync, isPending } = useWalkInSale()
  const [sale, setSale] = useState<WalkInSale | null>(null)

  const start = async () => {
    try {
      const next = await mutateAsync()
      setSale(next)
      choose(next.customer, () => setSale(null))
    } catch (error) {
      toast.error(getPermissionAwareErrorMessage(error, t('orders.walkIn.failed')))
    }
  }

  const stop = () => {
    setSale(null)
    choose(null)
  }

  const reason =
    sale && isAboveWalkInLimit(items, sale.limitGross, order)
      ? t('orders.walkIn.aboveLimit', { limit: formatCurrency(Number(sale.limitGross)) })
      : null

  return { sale, pending: isPending, start, stop, reason }
}
