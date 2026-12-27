import { useTranslation } from "react-i18next"
import type { Invoice } from "@/api/types"
import { InvoiceDiscountField } from "@/components/sales/InvoiceDiscountField"
import { useTaxFreeTotals } from "@/components/tax-case/tax-free-totals"
import type { DraftDiscount } from "@/lib/invoice-discount"
import { formatCurrency } from "@/lib/utils"

/** Net, VAT and gross of the draft; a tax-free case (AUT-3330) shows no VAT. */
export function InvoiceDraftTotals({
  invoice,
  totals,
  globalDiscount,
  discountBase,
  onGlobalDiscountChange,
}: {
  invoice: Invoice
  totals: { subtotal: number; discountTotal: number; net: number; taxTotal: number; total: number }
  globalDiscount: DraftDiscount | null
  /** The net the discount on the whole invoice is taken from. */
  discountBase: number
  onGlobalDiscountChange: (discount: DraftDiscount) => void
}) {
  const { t } = useTranslation("sales")
  const { tax, gross } = useTaxFreeTotals(invoice, { tax: totals.taxTotal, gross: totals.total }, totals.net)
  return (
    <div className="flex justify-end border-t pt-8">
      <div className="w-full space-y-3 @2xl:w-72">
        <div className="flex justify-between text-sm text-muted-foreground">
          <span>{t("invoices.draft.subtotal")}</span>
          <span>{formatCurrency(totals.subtotal)}</span>
        </div>
        {invoice.tax_mode !== "MARGIN_SCHEME" && (
          <div className="space-y-1">
            <div className="flex justify-between gap-2 text-sm text-muted-foreground">
              <label htmlFor="invoice-discount">{t("invoiceEditor.globalDiscount.label")}</label>
              {totals.discountTotal > 0 && (
                <span data-testid="invoice-discount-amount">{formatCurrency(-totals.discountTotal)}</span>
              )}
            </div>
            <InvoiceDiscountField
              id="invoice-discount"
              type={globalDiscount?.type}
              value={globalDiscount?.value}
              base={discountBase}
              typeLabel={t("invoiceEditor.globalDiscount.typeAria")}
              valueLabel={t("invoiceEditor.globalDiscount.label")}
              onChange={onGlobalDiscountChange}
            />
          </div>
        )}
        <div className="flex justify-between text-sm text-muted-foreground">
          <span>{t("invoices.draft.taxVat")}</span>
          <span>{formatCurrency(tax)}</span>
        </div>
        <div className="flex justify-between text-xl font-bold pt-3 border-t">
          <span>{t("invoices.draft.total")}</span>
          <span>{formatCurrency(gross)}</span>
        </div>
      </div>
    </div>
  )
}
