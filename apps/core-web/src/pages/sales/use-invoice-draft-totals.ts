import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import type { PageTotals } from '@/components/page/live-totals'
import { useTaxFreeTotals } from '@/components/tax-case/tax-free-totals'
import type { useInvoiceEditor } from '@/hooks/useInvoiceEditor'
import { roundMoney } from '@/lib/money'
import { formatCurrency } from '@/lib/utils'

type Editor = ReturnType<typeof useInvoiceEditor>

/** The VAT per rate, or one line with 0 while the tax case takes the VAT off (AUT-3330). */
function useVatLines(taxes: Editor['totals']['taxes'], isTaxFree: boolean) {
  const { t } = useTranslation('sales')
  if (isTaxFree) return [{ id: 'none', label: t('invoices.draft.taxVat'), text: formatCurrency(0), testId: 'document-total-tax' }]
  return taxes.map(({ rate, tax }) => ({ id: String(rate), label: t('orders.totals.tax', { rate }), text: formatCurrency(tax), testId: `document-total-tax-${rate}` }))
}

/** Amounts of the bar while the lines are being typed. Net, VAT and rounding always add up to gross. */
export function useInvoiceDraftTotals(invoice: Invoice, { customer, totals }: Pick<Editor, 'customer' | 'totals'>): PageTotals & Required<Pick<PageTotals, 'net'>> {
  const { t } = useTranslation('sales')
  const { subtotal, discountTotal, net } = totals
  const { tax, gross, taxes } = useTaxFreeTotals(invoice, { tax: totals.taxTotal, gross: totals.total, taxes: totals.taxes }, net)
  const vat = useVatLines(taxes, tax === 0 && totals.taxTotal !== 0)
  const rounding = roundMoney(gross - net - tax)
  const label = t('orders.totals.label')
  const grossLine = { id: 'gross', label: t('orders.totals.gross'), text: formatCurrency(gross), testId: 'document-total-gross' }
  // The margin scheme states no VAT.
  if (invoice.tax_mode === 'MARGIN_SCHEME') return { label, net: grossLine }
  return {
    label,
    leading: discountTotal === 0 ? [] : [
      { id: 'subtotal', label: t('invoices.draft.subtotal'), text: formatCurrency(subtotal) },
      { id: 'discount', label: t('invoiceEditor.lineItemsTable.discount'), text: formatCurrency(-discountTotal), testId: 'invoice-discount-amount' },
    ],
    net: { id: 'net', label: t('orders.totals.net'), text: formatCurrency(net), testId: 'document-total-net' },
    netStands: customer?.type === 'COMPANY',
    // A price agreed incl. VAT can differ by a cent from net plus VAT.
    vat: rounding === 0 ? vat : [...vat, { id: 'rounding', label: t('invoices.draft.rounding'), text: formatCurrency(rounding) }],
    gross: grossLine,
  }
}
