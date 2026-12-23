import type { ReceivableRow } from '@/api/receivables'
import { formatDate, formatIsoDateOnly } from '@/lib/format'
import { toNumber, type InvoiceSummary } from './customer-detail-model'

export type CustomerInvoiceRow = {
  id: string
  number: string | null
  date: string
  status: string
  total: number
  currency: string
  /** Formatted due date; null while the invoice has none (draft without a date set by hand, cancelled). */
  due: string | null
  /** Open amount from the receivables ledger; null when the invoice is not an open item. */
  open: number | null
  overdue: boolean
}

function dueDateOf(invoice: InvoiceSummary): string | null {
  const unset = invoice.status === 'CANCELLED' || (invoice.status === 'DRAFT' && !invoice.due_date_manual)
  return unset || !invoice.due_date ? null : formatDate(invoice.due_date)
}

const fromHistory = (invoice: InvoiceSummary): CustomerInvoiceRow => ({
  id: invoice.id,
  number: invoice.invoice_number,
  date: formatDate(invoice.date),
  status: invoice.status,
  total: toNumber(invoice.total_gross),
  currency: 'EUR',
  due: dueDateOf(invoice),
  open: null,
  overdue: false,
})

const fromOpenItem = (item: ReceivableRow): CustomerInvoiceRow => ({
  id: item.id,
  number: item.invoiceNumber ?? null,
  date: formatIsoDateOnly(item.invoiceDate),
  status: item.status,
  total: toNumber(item.gross),
  currency: item.currency,
  due: formatIsoDateOnly(item.dueDate),
  open: toNumber(item.outstanding),
  overdue: item.daysOverdue > 0 && toNumber(item.outstanding) > 0,
})

/**
 * Open items first, earliest due date first (so overdue ones lead), then the rest of the history.
 * The open items are complete, so an old unpaid invoice shows before its history page is loaded.
 */
export function buildCustomerInvoiceRows(
  history: InvoiceSummary[],
  openItems: ReceivableRow[],
  onlyOpen: boolean,
): CustomerInvoiceRow[] {
  const open = [...openItems].sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map(fromOpenItem)
  if (onlyOpen) return open
  const openIds = new Set(open.map((row) => row.id))
  return [...open, ...history.filter((invoice) => !openIds.has(invoice.id)).map(fromHistory)]
}
