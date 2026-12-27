import { format, isValid, parseISO } from "date-fns"
import { useTranslation } from "react-i18next"

import { CustomerSearch } from "@/components/sales/CustomerSearch"
import { CustomerBlockBadge } from "@/components/customers/CustomerBlockBadge"
import type { components } from "@/api/generated/openapi"
import { DateField } from "@/components/ui/date-field"
import { InfoHint } from "@/components/ui/info-hint"
import { Label } from "@/components/ui/label"
import type { useInvalidDateFields } from "@/hooks/useInvalidDateFields"
import type { useInvoiceEditor } from "@/hooks/useInvoiceEditor"
import { invoiceDateNote, type InvoiceDateField, type InvoiceDateNote } from "@/lib/invoice-date-plausibility"
import { dueBeforeInvoiceDate } from "@/lib/invoice-due-date"
import { getCustomerDisplayName } from "@/pages/customers/customer-detail-model"
import type { DRAFT_DATE_FIELDS } from "./invoice-draft-date-fields"
import { supplyDateRangeError } from "./invoice-draft-supply-dates"

type InvoiceEditor = ReturnType<typeof useInvoiceEditor>

type InvalidDraftDates = ReturnType<typeof useInvalidDateFields<(typeof DRAFT_DATE_FIELDS)[number]>>

const toIso = (date: Date | null) => (date ? format(date, "yyyy-MM-dd") : "")
const fromIso = (iso: string) => {
  const parsed = iso ? parseISO(iso) : null
  return parsed && isValid(parsed) ? parsed : null
}

const LABEL_CLASS = "text-muted-foreground uppercase text-xs font-bold tracking-wider"
const FIELD_CLASS = "flex flex-col items-start gap-2 @2xl:items-end"

type DateNotes = Record<InvoiceDateField, InvoiceDateNote | null>

/** AUT-3328: what is refused or unusual about each typed date. */
function draftDateNotes(editor: InvoiceEditor): DateNotes {
  return {
    dueDate: invoiceDateNote("dueDate", editor.dueDate),
    supplyDate: invoiceDateNote("supplyDate", editor.supplyDate),
    supplyDateTo: invoiceDateNote("supplyDateTo", editor.supplyDateTo),
  }
}

/** The line under a date input: a refusal in red, an unusual but possible date as a hint. */
function DraftDateMessage({ id, error, note }: { id: string; error?: string; note?: InvoiceDateNote | null }) {
  const { t } = useTranslation("sales")
  const refused = note === "outOfRange" ? t("invoices.draft.dateNotes.outOfRange") : error
  if (refused) {
    return (
      <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
        {refused}
      </p>
    )
  }
  if (!note || note === "outOfRange") return null
  return (
    <p id={`${id}-note`} role="status" className="text-xs font-medium text-warning">
      {t(`invoices.draft.dateNotes.${note}`)}
    </p>
  )
}

/** One optional date input of the draft. */
function DraftDateField({ id, label, value, onChange, hint, error, note, invalid, onInvalidChange }: {
  id: string
  label: string
  value: Date | null
  onChange: (date: Date | null) => void
  /** Explains what an empty field means, behind the info icon. */
  hint?: { label: string; text: string }
  error?: string
  note?: InvoiceDateNote | null
  /** The field holds a text that is no date; it shows its own reason. */
  invalid?: boolean
  onInvalidChange?: (invalid: boolean) => void
}) {
  const refused = note === "outOfRange"
  return (
    <div className={FIELD_CLASS}>
      <div className="flex items-center gap-1">
        <Label htmlFor={id} className={LABEL_CLASS}>
          {label}
        </Label>
        {hint && <InfoHint label={hint.label}>{hint.text}</InfoHint>}
      </div>
      <DateField
        id={id}
        className="@2xl:text-right"
        // AUT-3328: a year like 2126 or 0026 reaches the draft, which names it as implausible.
        anyYear
        aria-invalid={refused || undefined}
        aria-describedby={refused ? `${id}-error` : undefined}
        value={toIso(value)}
        onChange={(iso) => onChange(fromIso(iso))}
        onInvalidChange={onInvalidChange}
      />
      {!invalid && <DraftDateMessage id={id} error={error} note={note} />}
    </div>
  )
}

/** The bill-to customer with its address, and the invoice dates. The invoice date is set on issue. */
export function InvoiceDraftParties({ editor, dates, orderedBy }: {
  editor: InvoiceEditor
  dates?: InvalidDraftDates
  /** AUT-3337: who ordered; named when someone else is billed. */
  orderedBy?: components["schemas"]["InvoiceOrderingCustomerDto"]
}) {
  const { t } = useTranslation("sales")
  const notes = draftDateNotes(editor)

  return (
    <div className="grid grid-cols-1 gap-8 @2xl:grid-cols-2 @2xl:gap-12 mb-12">
      <div className="space-y-4">
        <Label id="invoice-draft-bill-to-label" className="text-muted-foreground uppercase text-xs font-bold tracking-wider">
          {t("invoices.draft.billTo")}
        </Label>
        <CustomerSearch value={editor.customer} onChange={editor.setCustomer} labelledBy="invoice-draft-bill-to-label" />

        {editor.customer && orderedBy && orderedBy.id !== editor.customer.id && (
          <p className="text-sm font-medium break-words" data-testid="invoice-draft-ordered-by">
            {t("invoices.draft.billedFor", { name: getCustomerDisplayName(orderedBy) })}
          </p>
        )}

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
        <div className={FIELD_CLASS}>
          <p className={LABEL_CLASS}>{t("invoices.draft.invoiceDate")}</p>
          <p className="text-sm" data-testid="invoice-draft-date">{t("invoices.draft.setOnIssue")}</p>
        </div>
        <DraftDateField
          id="invoice-draft-due-date"
          invalid={dates?.invalid.dueDate}
          note={notes.dueDate}
          onInvalidChange={dates?.report.dueDate}
          label={t("invoices.draft.dueDate")}
          value={editor.dueDate}
          onChange={editor.setDueDate}
          hint={{ label: t("invoices.draft.dueDateHintLabel"), text: t("invoices.draft.dueDateHint") }}
          error={dueBeforeInvoiceDate(new Date(), editor.dueDate) ? t("invoices.draft.dueBeforeInvoiceDate") : undefined}
        />
        <DraftDateField
          id="invoice-draft-supply-date"
          invalid={dates?.invalid.supplyDate}
          note={notes.supplyDate}
          onInvalidChange={dates?.report.supplyDate}
          label={t("invoices.draft.supplyDate")}
          value={editor.supplyDate}
          onChange={editor.setSupplyDate}
        />
        <DraftDateField
          id="invoice-draft-supply-date-to"
          invalid={dates?.invalid.supplyDateTo}
          note={notes.supplyDateTo}
          onInvalidChange={dates?.report.supplyDateTo}
          label={t("invoices.draft.supplyDateTo")}
          value={editor.supplyDateTo}
          onChange={editor.setSupplyDateTo}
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
