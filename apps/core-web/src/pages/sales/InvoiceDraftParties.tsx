import { format, isValid, parseISO } from "date-fns"
import { useTranslation } from "react-i18next"

import { CustomerSearch } from "@/components/sales/CustomerSearch"
import { CustomerBlockBadge } from "@/components/customers/CustomerBlockBadge"
import { DateField } from "@/components/ui/date-field"
import { Label } from "@/components/ui/label"
import type { useInvalidDateFields } from "@/hooks/useInvalidDateFields"
import type { useInvoiceEditor } from "@/hooks/useInvoiceEditor"
import { dueBeforeInvoiceDate } from "@/lib/invoice-due-date"
import type { DRAFT_DATE_FIELDS } from "./invoice-draft-date-fields"
import { supplyDateRangeError } from "./invoice-draft-supply-dates"

type InvoiceEditor = ReturnType<typeof useInvoiceEditor>

type InvalidDraftDates = ReturnType<typeof useInvalidDateFields<(typeof DRAFT_DATE_FIELDS)[number]>>

const toIso = (date: Date | null) => (date ? format(date, "yyyy-MM-dd") : "")
const fromIso = (iso: string) => {
  const parsed = iso ? parseISO(iso) : null
  return parsed && isValid(parsed) ? parsed : null
}

/** One date input of the draft; an empty value stays empty and shows a field error instead of crashing. */
function DraftDateField({ id, label, value, onChange, optional = false, error, invalid, onInvalidChange }: {
  id: string
  label: string
  value: Date | null
  onChange: (date: Date | null) => void
  /** An optional field may stay empty without an error. */
  optional?: boolean
  /** A specific error that replaces the required message. */
  error?: string
  /** The field holds a text that is no date; it shows its own reason. */
  invalid?: boolean
  onInvalidChange?: (invalid: boolean) => void
}) {
  const { t } = useTranslation("sales")
  const errorId = `${id}-error`
  return (
    <div className="flex flex-col items-start gap-2 @2xl:items-end">
      <Label htmlFor={id} className="text-muted-foreground uppercase text-xs font-bold tracking-wider">
        {label}
      </Label>
      <DateField
        id={id}
        className="@2xl:text-right"
        value={toIso(value)}
        onChange={(iso) => onChange(fromIso(iso))}
        onInvalidChange={onInvalidChange}
      />
      {!invalid && (error || (!value && !optional)) && (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error ?? t("invoices.draft.dateRequired")}
        </p>
      )}
    </div>
  )
}

/** The bill-to customer with its address, and the invoice and due dates. */
export function InvoiceDraftParties({ editor, dates }: { editor: InvoiceEditor; dates?: InvalidDraftDates }) {
  const { t } = useTranslation("sales")

  return (
    <div className="grid grid-cols-1 gap-8 @2xl:grid-cols-2 @2xl:gap-12 mb-12">
      <div className="space-y-4">
        <Label id="invoice-draft-bill-to-label" className="text-muted-foreground uppercase text-xs font-bold tracking-wider">
          {t("invoices.draft.billTo")}
        </Label>
        <CustomerSearch value={editor.customer} onChange={editor.setCustomer} labelledBy="invoice-draft-bill-to-label" />

        {editor.customer && (
          <div className="text-sm text-muted-foreground mt-2 pl-1 border-l-2 border-border space-y-1">
            <CustomerBlockBadge blockLevel={editor.customer.block_level} blockReason={editor.customer.block_reason} />
            <p>{editor.customer.address_street || t("invoices.draft.noStreet")}</p>
            <p>{editor.customer.address_zip} {editor.customer.address_city}</p>
            <p>{editor.customer.address_country}</p>
            <p className="mt-1">{t("invoices.draft.emailLabel", { email: editor.customer.email })}</p>
          </div>
        )}
      </div>

      <div className="space-y-4 @2xl:text-right">
        <DraftDateField
          id="invoice-draft-date"
          invalid={dates?.invalid.date}
          onInvalidChange={dates?.report.date}
          label={t("invoices.draft.invoiceDate")}
          value={editor.date}
          onChange={editor.setDate}
        />
        <DraftDateField
          id="invoice-draft-due-date"
          invalid={dates?.invalid.dueDate}
          onInvalidChange={(invalid) => {
            dates?.report.dueDate(invalid)
            // An unreadable entry counts as typed, so a new invoice date does not replace it (AUT-3256).
            if (invalid) editor.setDueDate(editor.dueDate)
          }}
          label={t("invoices.draft.dueDate")}
          value={editor.dueDate}
          onChange={editor.setDueDate}
          error={dueBeforeInvoiceDate(editor.date, editor.dueDate) ? t("invoices.draft.dueBeforeInvoiceDate") : undefined}
        />
        <DraftDateField
          id="invoice-draft-supply-date"
          invalid={dates?.invalid.supplyDate}
          onInvalidChange={dates?.report.supplyDate}
          label={t("invoices.draft.supplyDate")}
          value={editor.supplyDate}
          onChange={editor.setSupplyDate}
          optional
        />
        <DraftDateField
          id="invoice-draft-supply-date-to"
          invalid={dates?.invalid.supplyDateTo}
          onInvalidChange={dates?.report.supplyDateTo}
          label={t("invoices.draft.supplyDateTo")}
          value={editor.supplyDateTo}
          onChange={editor.setSupplyDateTo}
          optional
          error={
            supplyDateRangeError(editor.supplyDate, editor.supplyDateTo)
              ? t("invoices.draft.supplyRangeInvalid")
              : undefined
          }
        />
      </div>
    </div>
  )
}
