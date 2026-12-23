import type { Access } from "@/access/access"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"

import type { Invoice } from "@/api/types"
import { RegistryActionButton } from "@/features/actions/RegistryActionButton"
import { invoiceDiscardDraftAction } from "@/features/actions/invoice-actions"
import { usePublishCurrentRecordActions } from "@/features/actions/use-current-record-actions"
import { useDiscardSalesDraft } from "./useDiscardSalesDraft"

interface InvoiceDiscardDraftButtonProps {
  invoice: Pick<Invoice, "id" | "status" | "invoice_number" | "draft_number" | "sales_order_id">
  access: Access
  /** Drops the pending autosave so it cannot write to the discarded draft. */
  onBeforeDiscard: () => void
}

/** "Discard draft" of the draft page, also offered in Cmd+K; returns to the freed sales order. */
export function InvoiceDiscardDraftButton({ invoice, access, onBeforeDiscard }: InvoiceDiscardDraftButtonProps) {
  const { t } = useTranslation("sales")
  const navigate = useNavigate()
  const { discard, isPending } = useDiscardSalesDraft(
    () => void navigate(`/sales-orders/${invoice.sales_order_id}`, { replace: true }),
  )
  const action = invoiceDiscardDraftAction(t)
  const runContext = {
    onDiscardDraft: (draft: { id: string }) => {
      onBeforeDiscard()
      void discard(draft)
    },
  }
  usePublishCurrentRecordActions(
    "invoice", invoice, isPending ? [] : [action], runContext, access, invoice.invoice_number ?? invoice.id,
  )

  return (
    <RegistryActionButton
      action={action}
      record={invoice}
      access={access}
      runContext={runContext}
      variant="outline"
      className="min-h-11"
      loading={isPending}
    />
  )
}
