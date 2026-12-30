import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import { FactList, type FactListItem } from '@/components/page/FactList'
import { PageCard } from '@/components/page/PageCard'
import { useIsMobile } from '@/hooks/use-mobile'
import { formatCurrency, formatPercent } from '@/lib/format'
import { toNumber } from './invoice-detail-lines'
import type { useInvoiceTotals } from './use-invoice-totals'

type InvoiceTotals = ReturnType<typeof useInvoiceTotals>

/** AUT-3334: the invoice discount, and with more than one VAT rate its share per rate. */
function useDiscountItems(discount: Invoice['invoice_discount']): FactListItem[] {
  const { t } = useTranslation('sales')
  if (!discount) return []
  const shares = discount.rates.length > 1 ? discount.rates : []
  return [
    { id: 'subtotal', label: t('invoices.detail.totals.subtotal'), value: formatCurrency(toNumber(discount.subtotal)) },
    { id: 'discount', label: t('invoices.detail.totals.invoiceDiscount'), value: formatCurrency(-toNumber(discount.amount)) },
    ...shares.map(({ rate, amount }) => ({
      id: `discount-${rate}`,
      label: t('invoices.detail.totals.discountShare', { rate: formatPercent(toNumber(rate)) }),
      value: formatCurrency(-toNumber(amount)),
    })),
  ]
}

/** Amounts without VAT, and the VAT of all rates together. */
function useFurtherItems(invoice: Invoice): FactListItem[] {
  const { t } = useTranslation('sales')
  const discount = useDiscountItems(invoice.invoice_discount)
  if (invoice.tax_mode === 'MARGIN_SCHEME') return []
  const amounts = [
    { id: 'tax', label: t('invoices.detail.totals.taxTotal'), amount: (invoice.tax_breakdown?.length ?? 0) > 1 ? toNumber(invoice.total_tax) : 0 },
    { id: 'nova', label: t('invoices.detail.totals.nova'), amount: toNumber(invoice.nova_total) },
    { id: 'pass-through', label: t('invoices.detail.totals.passThrough'), amount: toNumber(invoice.pass_through_total) },
  ]
  return [...discount, ...amounts.filter(({ amount }) => amount !== 0).map(({ amount, ...item }) => ({ ...item, value: formatCurrency(amount) }))]
}

/** On a phone the bar has room for one amount only; the others stand here. */
function barItems({ net, vat = [], gross, due }: InvoiceTotals): FactListItem[] {
  const large = due?.total ?? gross ?? net
  const lines = [net, ...vat, ...(gross ? [gross] : []), ...(due?.lines ?? [])]
  return lines.filter((line) => line !== large).map(({ id, label, text }) => ({ id: `bar-${id}`, label, value: text }))
}

/** What the totals bar has no room for: discount, amounts without VAT and the note of the margin scheme. */
export function InvoiceAmountsCard({ invoice, totals }: { invoice: Invoice; totals: InvoiceTotals }) {
  const { t } = useTranslation('sales')
  const isPhone = useIsMobile()
  const further = useFurtherItems(invoice)
  const items = isPhone ? [...further, ...barItems(totals)] : further
  const note = invoice.tax_mode === 'MARGIN_SCHEME' ? invoice.margin_scheme_legal_note : null
  if (items.length === 0 && !note) return null
  return (
    <PageCard title={t('invoices.detail.totals.more')} testId="invoice-amounts">
      {items.length > 0 ? <div className="max-w-md"><FactList items={items} /></div> : null}
      {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
    </PageCard>
  )
}
