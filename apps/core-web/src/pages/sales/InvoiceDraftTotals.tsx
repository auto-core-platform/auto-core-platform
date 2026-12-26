import { useTranslation } from "react-i18next"
import type { Invoice } from "@/api/types"
import { useTaxFreeTotals } from "@/components/tax-case/tax-free-totals"
import { formatCurrency } from "@/lib/utils"

/** Net, VAT and gross of the draft; a tax-free case (AUT-3330) shows no VAT. */
export function InvoiceDraftTotals({
  invoice,
  totals,
}: {
  invoice: Invoice
  totals: { subtotal: number; taxTotal: number; total: number }
}) {
  const { t } = useTranslation("sales")
  const { tax, gross } = useTaxFreeTotals(invoice, { tax: totals.taxTotal, gross: totals.total }, totals.subtotal)
  return (
    <div className="flex justify-end border-t pt-8">
      <div className="w-full space-y-3 @2xl:w-64">
        <div className="flex justify-between text-sm text-muted-foreground">
          <span>{t("invoices.draft.subtotal")}</span>
          <span>{formatCurrency(totals.subtotal)}</span>
        </div>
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
