import { Loader2 } from "lucide-react"
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { DisabledReason, disabledReasonDescribedBy } from "@/components/ui/disabled-reason"
import { isCustomerBlocked } from "@/components/customers/CustomerBlockBadge"
import { CustomerBlockOverrideControl } from "@/components/customers/CustomerBlockOverrideControl"
import { InvoiceNumberSettingsLink } from "./InvoiceNumberSettingsLink"
import { TaxCaseAccountLink } from "./TaxCaseAccountLink"
import { EditCustomerLink } from "./EditCustomerLink"
import { UnbilledQuantityNotice } from "./UnbilledQuantityNotice"
import { UnusualDatesNotice } from "./UnusualDatesNotice"
import type { unusualInvoiceDates } from "@/lib/invoice-date-plausibility"
import type { UnbilledLine } from "@/lib/invoice-unbilled-lines"

interface InvoiceFinalizeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  isFinalizing: boolean
  errorMessage: string | null
  /** Set when the error is fixed in the settings (taken invoice number). */
  errorSettingsPath?: string | null
  /** Set when the revenue account of the invoice's tax case is missing. */
  taxCaseAccountPath?: string
  /** Set when the error is fixed on the customer's record (missing UID or address). */
  customerFixPath?: string
  onConfirm: () => void
  /** Set when the invoice bills less than the order; confirming then drops the rest. */
  unbilledLines?: UnbilledLine[] | null
  /** Unusual dates of the draft; confirming the dialog confirms them. */
  unusualDates?: ReturnType<typeof unusualInvoiceDates>
  customerBlockLevel?: string | null
  customerBlockReason?: string | null
  isOwner?: boolean
  overrideEnabled?: boolean
  onOverrideEnabledChange?: (enabled: boolean) => void
  overrideReason?: string
  onOverrideReasonChange?: (reason: string) => void
  /** What else the invoice lacks, and why it cannot be confirmed then (AUT-4910). */
  notice?: ReactNode
  blockedReason?: string | null
}

function isFinalizeConfirmBlocked(props: {
  customerBlockLevel?: string | null
  isOwner?: boolean
  overrideEnabled?: boolean
  overrideReason?: string
}): boolean {
  if (!isCustomerBlocked(props.customerBlockLevel)) {
    return false
  }
  return !props.isOwner || !props.overrideEnabled || !props.overrideReason?.trim()
}

export function InvoiceFinalizeDialog(props: InvoiceFinalizeDialogProps) {
  const {
    open,
    onOpenChange,
    isFinalizing,
    errorMessage,
    errorSettingsPath,
    taxCaseAccountPath,
    customerFixPath,
    onConfirm,
    unbilledLines,
    unusualDates,
    customerBlockLevel,
    customerBlockReason,
    isOwner = false,
    overrideEnabled = false,
    onOverrideEnabledChange,
    overrideReason = "",
    onOverrideReasonChange,
    notice,
    blockedReason = null,
  } = props
  const { t } = useTranslation(['sales', 'common'])
  const confirmBlocked = isFinalizeConfirmBlocked(props) || Boolean(blockedReason)
  const reasonId = useId()

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('sales:invoiceEditor.finalizeDialog.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('sales:invoiceEditor.finalizeDialog.description')}
          </AlertDialogDescription>
          {isCustomerBlocked(customerBlockLevel) ? (
            <CustomerBlockOverrideControl
              blockLevel={customerBlockLevel}
              blockReason={customerBlockReason}
              isOwner={isOwner}
              overrideEnabled={overrideEnabled}
              onOverrideEnabledChange={(v) => onOverrideEnabledChange?.(v)}
              overrideReason={overrideReason}
              onOverrideReasonChange={(v) => onOverrideReasonChange?.(v)}
            />
          ) : null}
          {notice}
          {unbilledLines ? <UnbilledQuantityNotice lines={unbilledLines} /> : null}
          <UnusualDatesNotice dates={unusualDates} />
          {errorMessage ? (
            <p className="text-sm text-destructive" role="alert">
              {errorMessage}
            </p>
          ) : null}
          {errorSettingsPath ? <InvoiceNumberSettingsLink to={errorSettingsPath} /> : null}
          <TaxCaseAccountLink to={taxCaseAccountPath} />
          {customerFixPath ? <EditCustomerLink to={customerFixPath} /> : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isFinalizing}>{t('common:actions.cancel')}</AlertDialogCancel>
          <div className="flex flex-col gap-1 sm:items-end">
          <Button
            type="button"
            variant="destructive"
            className="max-sm:min-h-11"
            disabled={isFinalizing || confirmBlocked}
            aria-busy={isFinalizing}
            aria-describedby={disabledReasonDescribedBy(reasonId, blockedReason)}
            onClick={onConfirm}
          >
            {isFinalizing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {unbilledLines
              ? t('sales:invoiceEditor.finalizeDialog.unbilled.confirm')
              : t('sales:invoiceEditor.finalizeDialog.confirm')}
            {isFinalizing ? (
              <span className="sr-only">{t('sales:invoiceEditor.finalizeDialog.finalizing')}</span>
            ) : null}
          </Button>
          <DisabledReason id={reasonId} reason={blockedReason} />
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
