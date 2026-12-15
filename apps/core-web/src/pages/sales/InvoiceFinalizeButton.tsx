import type { Access } from "@/access/access"
import type { Invoice } from "@/api/types"
import { DisabledReason, disabledReasonDescribedBy } from "@/components/ui/disabled-reason"
import { RegistryActionButton } from "@/features/actions/RegistryActionButton"
import type { invoiceFinalizeAction } from "@/features/actions/invoice-actions"

const REASON_ID = "invoice-finalize-reason"

interface InvoiceFinalizeButtonProps {
  action: ReturnType<typeof invoiceFinalizeAction>
  invoice: Pick<Invoice, "id" | "status" | "invoice_number" | "draft_number" | "sales_order_id">
  access: Access
  runContext: { openFinalize: () => void }
  disabled: boolean
  busy: boolean
  /** Why the draft content blocks issuing; shown as one line under the button while it is disabled. */
  reason: string | null
  title: string | undefined
}

/** The "issue invoice" button with its visible reason line (never only a tooltip). */
export function InvoiceFinalizeButton({ action, invoice, access, runContext, disabled, busy, reason, title }: InvoiceFinalizeButtonProps) {
  const shownReason = disabled ? reason : null
  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <RegistryActionButton
        action={action}
        record={invoice}
        access={access}
        runContext={runContext}
        variant="destructive"
        className="max-sm:min-h-11"
        disabled={disabled}
        loading={busy}
        aria-busy={busy}
        aria-describedby={disabledReasonDescribedBy(REASON_ID, shownReason)}
        title={title}
      />
      <DisabledReason id={REASON_ID} reason={shownReason} />
    </div>
  )
}
