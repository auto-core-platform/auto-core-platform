import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import type { DocumentTotalLine, DocumentTotalsBarProps } from '@/components/document/DocumentTotalsBar'
import { formatCurrency, formatPercent } from '@/lib/format'
import { parseCustomerCredit } from '@/components/finance/CustomerCreditNotice'
import { hasInvoiceBalance } from './invoice-balance-display'
import { toNumber } from './invoice-detail-lines'

const line = (id: string, label: string, amount: number): DocumentTotalLine => ({ id, label, text: formatCurrency(amount), testId: `invoice-total-${id}` })

/** One line per VAT rate; its net base is named only where there are several. An invoice without a breakdown shows the VAT in one line. */
function useVatLines(invoice: Invoice): DocumentTotalLine[] {
  const { t } = useTranslation('sales')
  const breakdown = invoice.tax_breakdown ?? []
  if (breakdown.length === 0) return [line('tax', t('invoices.detail.totals.tax'), toNumber(invoice.total_tax))]
  const labelOf = (rate: string, net: string) =>
    breakdown.length === 1 ? t('invoices.detail.totals.taxRate', { rate }) : t('invoices.detail.totals.taxRateRow', { rate, net })
  return breakdown.map(({ rate, net, tax }) => line(`tax-${rate}`, labelOf(formatPercent(toNumber(rate)), formatCurrency(toNumber(net))), toNumber(tax)))
}

/** Paid in full with money, not given up (AUT-4237). */
function isPaidUp(reduced: number, paid: number, open: number) {
  return reduced <= 0 && paid > 0 && open <= 0
}

/**
 * What was credited, paid and written off, and what is still open: gross − credited − paid − written off = open. The open amount is left out where
 * gross says it all (nothing paid yet, or paid in full) and where too much was paid: the notice names that credit.
 */
function useDue(invoice: Invoice, gross: DocumentTotalLine): DocumentTotalsBarProps['due'] {
  const { t } = useTranslation('sales')
  if (!hasInvoiceBalance(invoice)) return undefined
  const paid = toNumber(invoice.paid_amount)
  const open = toNumber(invoice.outstanding_amount)
  const credited = toNumber(invoice.credited_amount)
  const writtenOff = toNumber(invoice.written_off_amount)
  const lines = [
    ...(credited > 0 ? [line('credited', t('invoices.detail.totals.credited'), -credited)] : []),
    ...(paid > 0 ? [line('paid', t('invoices.detail.totals.paid'), paid)] : []),
    ...(writtenOff > 0 ? [line('written-off', t('invoices.detail.totals.writtenOff'), writtenOff)] : []),
  ]
  const isSettled = parseCustomerCredit(invoice.customer_credit_amount) > 0 || isPaidUp(credited + writtenOff, paid, open)
  const isAllOpen = open === toNumber(invoice.total_gross)
  return { lines, total: isSettled || isAllOpen ? gross : line('outstanding', t('invoices.detail.totals.outstanding'), open) }
}

/** The amounts of the bar. A margin-scheme invoice knows only its gross amount. */
export function useInvoiceTotals(invoice: Invoice): Omit<DocumentTotalsBarProps, 'primaryAction'> & Required<Pick<DocumentTotalsBarProps, 'net'>> {
  const { t } = useTranslation('sales')
  const vat = useVatLines(invoice)
  const gross = line('gross', t('invoices.detail.totals.total'), toNumber(invoice.total_gross))
  const due = useDue(invoice, gross)
  const label = t('orders.totals.label')
  // Money paid for the customer and NoVA carry no VAT and stand on their own, as on the PDF.
  const net = toNumber(invoice.total_net) - toNumber(invoice.pass_through_total) - toNumber(invoice.nova_total)
  if (invoice.tax_mode === 'MARGIN_SCHEME') return { label, net: gross, due }
  return { label, net: line('net', t('invoices.detail.totals.net'), net), vat, gross, due }
}
