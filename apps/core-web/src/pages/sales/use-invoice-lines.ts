import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { Invoice } from '@/api/types'
import { useWorkshopOrder } from '@/api/workshop'
import { calculateTotalSavings, groupLinesByTask, summarizeInvoiceLine } from './invoice-detail-lines'
import { useInvoiceSite } from './use-invoice-site'

/** The workshop order behind the invoice. It is bound to the invoice's site: from another site the read would 404 (AUT-2848). */
function useInvoiceWorkshopOrder(invoice: Invoice) {
  const access = useAccess()
  const { isOtherSite } = useInvoiceSite(invoice)
  const readable = !isOtherSite && can(access, 'workshop.order.read')
  return useWorkshopOrder(readable ? (invoice.workshop_order_id ?? '') : '')
}

/** Line math and, for workshop invoices, the grouping of lines under the order's tasks. */
export function useInvoiceLines(invoice: Invoice) {
  const { t } = useTranslation('sales')
  const { data: order, isLoading, error } = useInvoiceWorkshopOrder(invoice)
  const lines = useMemo(() => invoice.items.map(summarizeInvoiceLine), [invoice])
  const groups = useMemo(
    () =>
      groupLinesByTask(order?.tasks, lines, {
        additionalItems: t('invoices.detail.additionalItems'),
        workshopTasks: t('invoices.detail.workshopTasks'),
      }),
    [order, lines, t],
  )
  return { order, lines, groups, savings: calculateTotalSavings(invoice, lines), isLoading, groupsFailed: Boolean(error) && !order }
}

export type InvoiceLinesState = ReturnType<typeof useInvoiceLines>
