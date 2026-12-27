import type { Access } from "@/access/access"
import { useTranslation } from "react-i18next"

import type { Invoice, SalesOrderStatus } from "@/api/types"
import { DocumentSaveIndicator } from "@/components/document-save/DocumentSaveIndicator"
import { invoiceFinalizeAction } from "@/features/actions/invoice-actions"
import { usePublishCurrentRecordActions } from "@/features/actions/use-current-record-actions"
import type { DocumentSaveStatus } from "@/hooks/useDebouncedAutoSave"
import { InvoiceDiscardDraftButton } from "./InvoiceDiscardDraftButton"
import { InvoiceFinalizeButton } from "./InvoiceFinalizeButton"

export interface InvoiceDraftActionsProps {
  invoice: Pick<Invoice, "id" | "status" | "invoice_number" | "draft_number" | "sales_order_id" | "sales_order">
  access: Access
  saveStatus: DocumentSaveStatus
  salesOrderStatus: SalesOrderStatus | undefined
  salesOrderBlocksFinalize: boolean
  isValid: boolean
  /** Why issuing is blocked by the draft content; shown under the button while it is disabled. */
  blockReason?: string | null
  isFinalizeBusy: boolean
  onFinalize: () => void
  /** Drops the pending autosave so it cannot write to the discarded draft. */
  onBeforeDiscard: () => void
}

/** Autosave status and the discard and finalize actions of the draft page, also offered in Cmd+K. */
export function InvoiceDraftActions({
  invoice,
  access,
  saveStatus,
  salesOrderStatus,
  salesOrderBlocksFinalize,
  isValid,
  blockReason = null,
  isFinalizeBusy,
  onFinalize,
  onBeforeDiscard,
}: InvoiceDraftActionsProps) {
  const { t } = useTranslation("sales")
  const action = invoiceFinalizeAction(t)
  const runContext = { openFinalize: onFinalize }
  const disabled = !isValid || isFinalizeBusy || salesOrderBlocksFinalize
  usePublishCurrentRecordActions(
    "invoice", invoice, disabled ? [] : [action], runContext, access, invoice.invoice_number ?? invoice.id,
  )

  return (
    <div className="flex flex-wrap items-center gap-4">
      <DocumentSaveIndicator status={saveStatus} />
      {salesOrderBlocksFinalize && salesOrderStatus === "INVOICED" && (
        <p className="text-sm text-muted-foreground max-w-sm text-right">
          {t("finalize.salesOrderBlocked")}
        </p>
      )}
      <InvoiceDiscardDraftButton invoice={invoice} access={access} onBeforeDiscard={onBeforeDiscard} />
      <InvoiceFinalizeButton
        action={action}
        invoice={invoice}
        access={access}
        runContext={runContext}
        disabled={disabled}
        busy={isFinalizeBusy}
        reason={blockReason}
        title={salesOrderStatus === "INVOICED" ? t("finalize.salesOrderBlocked") : undefined}
      />
    </div>
  )
}
