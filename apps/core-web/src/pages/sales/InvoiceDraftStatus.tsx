import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"

import type { Invoice } from "@/api/types"
import { Button } from "@/components/ui/button"
import { APP_ROUTE_PATHS } from "@/lib/app-route-paths"
import { translateSalesApiError } from "@/features/sales/sales-api-error-i18n"
import type { InvoiceDraftView } from "./invoice-draft-view"
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { Empty, EmptyDescription } from '@/components/ui/empty'

interface InvoiceDraftStatusProps {
  view: Exclude<InvoiceDraftView["view"], "editable">
  invoice: Invoice | undefined
  error: unknown
}

/** What the draft page shows instead of the editor. */
export function InvoiceDraftStatus({ view, invoice, error }: InvoiceDraftStatusProps) {
  const { t } = useTranslation("sales")

  if (view === "notFound") {
    return (
      <Empty>
        <EmptyDescription>{t("invoices.draft.notFound")}</EmptyDescription>
      </Empty>
    )
  }
  if (view === "loading") {
    return <DetailSkeleton label={t("invoices.draft.loading")} />
  }
  if (view === "loadFailed") {
    return (
      <Empty>
        <EmptyDescription>{translateSalesApiError(t, error, "errors.loadFailed")}</EmptyDescription>
      </Empty>
    )
  }

  const isUnsupported = view === "unsupported"
  const workshopOrderId = isUnsupported ? invoice?.workshop_order_id : null
  return (
    <div className="max-w-xl mx-auto space-y-4 p-8">
      <h1 className="text-2xl font-semibold tracking-tight">
        {workshopOrderId
          ? t("invoices.draft.unsupportedWorkshopTitle")
          : isUnsupported
            ? t("invoices.draft.unsupportedTitle")
            : t("invoices.draft.notEditableTitle")}
      </h1>
      <p className="text-muted-foreground">
        {workshopOrderId
          ? t("invoices.draft.unsupportedWorkshopDescription")
          : isUnsupported
            ? t("invoices.draft.unsupportedDescription")
            : t("invoices.draft.notEditableDescription")}
      </p>
      {workshopOrderId ? (
        <Button asChild className="max-sm:min-h-11 max-sm:w-full">
          <Link to={APP_ROUTE_PATHS.workshopOrderDetail.replace(":id", workshopOrderId)}>
            {t("invoices.draft.openWorkshopOrder")}
          </Link>
        </Button>
      ) : null}
      <Button asChild variant="outline" className="max-sm:min-h-11 max-sm:w-full">
        <Link to={`/sales/invoices/${invoice?.id}`}>{t("invoices.draft.viewInvoice")}</Link>
      </Button>
    </div>
  )
}
