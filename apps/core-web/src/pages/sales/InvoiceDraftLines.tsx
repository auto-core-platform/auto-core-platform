import { useTranslation } from 'react-i18next'
import { useReportTotals } from '@/components/page/live-totals'
import { InvoiceDiscountField } from '@/components/sales/InvoiceDiscountField'
import { InvoiceLineItemsTable } from '@/components/sales/InvoiceLineItemsTable'
import { formatCurrency } from '@/lib/utils'
import { useInvoiceDraft } from './invoice-draft-context'
import { useInvoiceDraftTotals } from './use-invoice-draft-totals'

/** Discount on the whole invoice, below the lines it is taken from. */
function WholeInvoiceDiscount() {
  const { t } = useTranslation('sales')
  const { editor: { globalDiscount, discountBase, setGlobalDiscount, totals }, readOnly } = useInvoiceDraft()
  const label = t('invoiceEditor.globalDiscount.label')
  if (readOnly) {
    if (totals.discountTotal === 0) return null
    return <p className="ml-auto text-sm text-muted-foreground">{label}: <span className="tabular-nums text-foreground">{formatCurrency(-totals.discountTotal)}</span></p>
  }
  return (
    <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 max-sm:w-full sm:ml-auto">
      <label htmlFor="invoice-discount" className="text-sm text-muted-foreground sm:pt-2">{label}</label>
      <div className="w-44 max-sm:w-full">
        <InvoiceDiscountField
          id="invoice-discount"
          type={globalDiscount?.type}
          value={globalDiscount?.value}
          base={discountBase}
          typeLabel={t('invoiceEditor.globalDiscount.typeAria')}
          valueLabel={label}
          onChange={setGlobalDiscount}
        />
      </div>
    </div>
  )
}

/** The lines of the draft; what they add up to goes to the bar of the page while typing. */
export function InvoiceDraftLines() {
  const { t } = useTranslation('sales')
  const { invoice, editor, readOnly, onRemoveLine, onOpenPartSearch } = useInvoiceDraft()
  useReportTotals(useInvoiceDraftTotals(invoice, editor))
  const isMargin = invoice.tax_mode === 'MARGIN_SCHEME'
  return (
    <InvoiceLineItemsTable
      items={editor.items}
      linkedLines={editor.linkedLines}
      // A workshop draft is changed in the workshop, so only a sales draft says where.
      linkedHint={readOnly || invoice.workshop_order_id ? undefined : t('invoiceEditor.lineItemsTable.linkedHint')}
      allowedTaxRates={editor.allowedTaxRates}
      globalDiscount={editor.globalDiscount}
      onUpdateItem={editor.updateItem}
      onRemoveItem={onRemoveLine}
      onOpenPartSearch={onOpenPartSearch}
      onAddItem={editor.addItem}
      readOnly={readOnly}
      isMargin={isMargin}
    >
      {isMargin ? <p className="text-sm text-muted-foreground">{invoice.margin_scheme_legal_note}</p> : <WholeInvoiceDiscount />}
    </InvoiceLineItemsTable>
  )
}
