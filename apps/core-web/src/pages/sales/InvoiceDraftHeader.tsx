import type { Access } from '@/access/access'
import { ArrowLeft } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"

import type { Invoice, SalesOrderStatus } from "@/api/types"
import { DocumentSaveIndicator } from "@/components/document-save/DocumentSaveIndicator"
import { StatusBadge } from "@/components/status/StatusBadge"
import { Button } from "@/components/ui/button"
import { RegistryActionButton } from "@/features/actions/RegistryActionButton"
import { invoiceFinalizeAction } from "@/features/actions/invoice-actions"
import { usePublishCurrentRecordActions } from "@/features/actions/use-current-record-actions"
import type { DocumentSaveStatus } from "@/hooks/useDebouncedAutoSave"

interface InvoiceDraftHeaderProps {
  invoice: Pick<Invoice, "id" | "status" | "invoice_number" | "sales_order_id">
  access: Access
  saveStatus: DocumentSaveStatus
  salesOrderStatus: SalesOrderStatus | undefined
  salesOrderBlocksFinalize: boolean
  isValid: boolean
  isFinalizeBusy: boolean
  onFinalize: () => void
}

/** Back link, title, autosave status and the finalize action of the draft page. */
export function InvoiceDraftHeader({
  invoice,
  access,
  saveStatus,
  salesOrderStatus,
  salesOrderBlocksFinalize,
  isValid,
  isFinalizeBusy,
  onFinalize,
}: InvoiceDraftHeaderProps) {
  const { t } = useTranslation("sales")
  const action = invoiceFinalizeAction(t)
  const runContext = { openFinalize: onFinalize }
  const disabled = !isValid || isFinalizeBusy || salesOrderBlocksFinalize
  usePublishCurrentRecordActions(
    "invoice", invoice, disabled ? [] : [action], runContext, access, invoice.invoice_number ?? invoice.id,
  )

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" asChild>
          <Link to={`/sales-orders/${invoice.sales_order_id}`} aria-label={t("invoices.draft.backToOrderAria")}>
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <h1 className="text-2xl font-semibold tracking-tight">{t("invoices.draft.title")}</h1>
        <StatusBadge status="DRAFT" />
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <DocumentSaveIndicator status={saveStatus} />
        {salesOrderBlocksFinalize && salesOrderStatus === "INVOICED" && (
          <p className="text-sm text-muted-foreground max-w-sm text-right">
            {t("finalize.salesOrderBlocked")}
          </p>
        )}
        <RegistryActionButton
          action={action}
          record={invoice}
          access={access}
          runContext={runContext}
          variant="destructive"
          className="max-sm:min-h-11"
          disabled={disabled}
          loading={isFinalizeBusy}
          aria-busy={isFinalizeBusy}
          title={salesOrderStatus === "INVOICED" ? t("finalize.salesOrderBlocked") : undefined}
        />
      </div>
    </div>
  )
}
