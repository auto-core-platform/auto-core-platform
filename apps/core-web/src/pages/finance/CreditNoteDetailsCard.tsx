import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PageCard } from '@/components/page/PageCard'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { isAfterDateInput, latestNotFutureDateInput } from '@/lib/date-utils'
import { BookingDayText } from '@/features/posting-date/BookingDayText'
import { bookingDayNote, firstBookableDay } from '@/features/posting-date/booking-lock'
import { formatDateShort } from '@/lib/format'
import type { CreditNoteDraft } from './useCreditNoteDraft'

function Field({ id, label, required, error, children }: { id: string; label: string; required?: boolean; error: string | null; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className={required ? "after:ml-0.5 after:text-destructive after:content-['*']" : undefined}>{label}</Label>
      {children}
      {error ? <p id={`${id}-hint`} role="alert" className="text-xs text-destructive">{error}</p> : null}
    </div>
  )
}

function ReasonField({ draft }: { draft: CreditNoteDraft }) {
  const { t } = useTranslation('finance')
  const missing = !draft.reason.trim()
  return (
    <Field id="credit-note-reason" label={t('columns.reason')} required error={missing ? t('creditNotes.detail.toast.reasonRequired') : null}>
      <Input
        id="credit-note-reason"
        value={draft.reason}
        aria-required
        aria-invalid={missing}
        aria-describedby={missing ? 'credit-note-reason-hint' : undefined}
        onChange={(event) => {
          draft.setReason(event.target.value)
          draft.queueAutoSave({ reason: event.target.value })
        }}
      />
    </Field>
  )
}

/** Why the date cannot stay: before the invoice or in the future. A closed day has its own line. */
function useDateError(draft: CreditNoteDraft, invoiceDate: string | undefined, latestDate: string): string | null {
  const { t } = useTranslation('finance')
  if (draft.dateBeforeInvoice) return t('creditNotes.createDialog.beforeInvoiceDateHint', { date: formatDateShort(invoiceDate) })
  return isAfterDateInput(draft.date, latestDate) ? t('creditNotes.createDialog.futureDateHint') : null
}

function CreditDateField({ draft, invoiceDate }: { draft: CreditNoteDraft; invoiceDate: string | undefined }) {
  const { t } = useTranslation('finance')
  // The invoice date was set in the site time zone and is never in the future for the API.
  const latestDate = latestNotFutureDateInput(invoiceDate)
  const note = bookingDayNote(draft.date, draft.dateLock, invoiceDate)
  const dateError = useDateError(draft, invoiceDate, latestDate)
  const error = note?.refused ? null : dateError
  return (
    <Field id="credit-note-date" label={t('columns.date')} error={error}>
      <DateField
        id="credit-note-date"
        minDate={firstBookableDay(invoiceDate, draft.knownLock)}
        maxDate={latestDate}
        value={draft.date}
        aria-invalid={error !== null || Boolean(note?.refused)}
        aria-describedby={error || note ? 'credit-note-date-hint' : undefined}
        onInvalidChange={draft.invalidDates.report.date}
        onChange={(date) => {
          draft.setDate(date)
          draft.queueAutoSave({ date })
        }}
      />
      {error ? null : <BookingDayText id="credit-note-date-hint" note={note} />}
    </Field>
  )
}

/** Reason and date of a draft; the changes save themselves. */
export function CreditNoteDetailsCard({ draft, invoiceDate }: { draft: CreditNoteDraft; invoiceDate: string | undefined }) {
  const { t } = useTranslation('finance')
  return (
    <PageCard title={t('creditNotes.detail.creditInfo')}>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
        <ReasonField draft={draft} />
        <CreditDateField draft={draft} invoiceDate={invoiceDate} />
      </div>
    </PageCard>
  )
}
