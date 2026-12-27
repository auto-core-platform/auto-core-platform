import { format } from "date-fns"
import { useTranslation } from "react-i18next"

import type { unusualInvoiceDates } from "@/lib/invoice-date-plausibility"

const FIELD_LABELS = {
  dueDate: "invoices.draft.dueDate",
  supplyDate: "invoices.draft.supplyDate",
  supplyDateTo: "invoices.draft.supplyDateEnd",
} as const

/** AUT-3328: names the unusual dates again before the invoice is issued. */
export function UnusualDatesNotice({ dates }: { dates?: ReturnType<typeof unusualInvoiceDates> }) {
  const { t } = useTranslation("sales")
  if (!dates?.length) return null
  return (
    <div role="status" data-testid="invoice-unusual-dates" className="text-sm font-medium text-warning">
      <p>{t("invoiceEditor.finalizeDialog.checkDates")}</p>
      <ul className="list-disc pl-5">
        {dates.map(({ field, date, note }) => (
          <li key={field}>
            {t(FIELD_LABELS[field])} {format(date, "dd.MM.yyyy")}: {t(`invoices.draft.dateNotes.${note}`)}
          </li>
        ))}
      </ul>
    </div>
  )
}
