import { ArrowLeft } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"

import { StatusBadge } from "@/components/status/StatusBadge"
import { Button } from "@/components/ui/button"
import { APP_ROUTE_PATHS } from "@/lib/app-route-paths"
import { formatInvoiceNumber } from "@/lib/format/display"
import { isFreeInvoice } from "./free-invoice"
import { InvoiceDraftActions, type InvoiceDraftActionsProps } from "./InvoiceDraftActions"

type InvoiceDraftHeaderProps = InvoiceDraftActionsProps & { salesOrderNumber?: string }

/** Back link and title of the draft page, next to its actions. */
export function InvoiceDraftHeader({ salesOrderNumber, ...actions }: InvoiceDraftHeaderProps) {
  const { t } = useTranslation("sales")
  const { invoice } = actions

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" asChild>
          {isFreeInvoice(invoice) ? (
            <Link to={APP_ROUTE_PATHS.salesInvoices} aria-label={t("invoices.draft.backToListAria")}>
              <ArrowLeft className="h-4 w-4" />
            </Link>
          ) : (
            <Link to={`/sales-orders/${invoice.sales_order_id}`} aria-label={t("invoices.draft.backToOrderAria")}>
              <ArrowLeft className="h-4 w-4" />
            </Link>
          )}
        </Button>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              {t("invoices.draft.title", { number: formatInvoiceNumber(invoice) })}
            </h1>
            <StatusBadge status="DRAFT" />
          </div>
          {salesOrderNumber && !isFreeInvoice(invoice) && (
            <p className="text-sm text-muted-foreground">
              <Link
                to={`/sales-orders/${invoice.sales_order_id}`}
                className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
              >
                {t("invoices.draft.fromOrder", { orderNumber: salesOrderNumber })}
              </Link>
            </p>
          )}
        </div>
      </div>
      <InvoiceDraftActions {...actions} />
    </div>
  )
}
