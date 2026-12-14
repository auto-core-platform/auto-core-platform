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

/** The source document of a draft that the editor does not support (workshop order or vehicle sale). */
function draftSource(invoice: Invoice | undefined, unsupported: boolean) {
  if (!unsupported || invoice?.status !== "DRAFT") return null
  if (invoice.workshop_order_id) {
    return {
      path: APP_ROUTE_PATHS.workshopOrderDetail.replace(":id", invoice.workshop_order_id),
      titleKey: "invoices.draft.unsupportedWorkshopTitle",
      descriptionKey: "invoices.draft.unsupportedWorkshopDescription",
      labelKey: "invoices.draft.openWorkshopOrder",
    } as const
  }
  if (invoice.vehicle_sale_id) {
    return {
      path: APP_ROUTE_PATHS.vehicleStockSaleDetail.replace(":id", invoice.vehicle_sale_id),
      titleKey: "invoices.draft.unsupportedVehicleSaleTitle",
      descriptionKey: "invoices.draft.unsupportedVehicleSaleDescription",
      labelKey: "invoices.draft.openVehicleSale",
    } as const
  }
  return null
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

  const source = draftSource(invoice, view === "unsupported")
  return (
    <div className="max-w-xl mx-auto space-y-4 p-8">
      <h1 className="text-2xl font-semibold tracking-tight">
        {source
          ? t(source.titleKey)
          : view === "unsupported"
            ? t("invoices.draft.unsupportedTitle")
            : t("invoices.draft.notEditableTitle")}
      </h1>
      <p className="text-muted-foreground">
        {source
          ? t(source.descriptionKey)
          : view === "unsupported"
            ? t("invoices.draft.unsupportedDescription")
            : t("invoices.draft.notEditableDescription")}
      </p>
      <div className="flex flex-wrap gap-2 max-sm:flex-col">
        {source ? (
          <Button asChild className="max-sm:min-h-11 max-sm:w-full">
            <Link to={source.path}>{t(source.labelKey)}</Link>
          </Button>
        ) : null}
        <Button asChild variant="outline" className="max-sm:min-h-11 max-sm:w-full">
          <Link to={`/sales/invoices/${invoice?.id}`}>{t("invoices.draft.viewInvoice")}</Link>
        </Button>
      </div>
    </div>
  )
}
