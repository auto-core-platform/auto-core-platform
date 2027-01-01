import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { Invoice } from '@/api/types'
import {
  useCreateCreditNote,
  useInvoiceCreditContext,
} from '@/api/useCreditNotes'
import { CreditLinesFields, CreditPreview } from '@/components/finance/credit-lines-form-fields'
import { useCreditLinesForm } from '@/components/finance/use-credit-lines-form'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { type BookingLock, useBookingLock } from '@/api/usePostingLock'
import { DateField } from '@/components/ui/date-field'
import { BookingDayText } from '@/features/posting-date/BookingDayText'
import { bookingDayNote, firstBookableDay, lockOfDay, refusedLock, type BookingDayNote } from '@/features/posting-date/booking-lock'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { isAfterDateInput, isBeforeDateInput, latestNotFutureDateInput } from '@/lib/date-utils'
import { DEFAULT_SITE_TIMEZONE, defaultCreditNoteDate } from '@/lib/credit-note-date'
import { formatDateShort } from '@/lib/format'
import { isCollectiveInvoice } from '@/features/actions/invoice-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { guardDateSave } from '@/components/ui/date-guard'

type CreateCreditNoteDialogProps = {
  invoice: Invoice
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (creditNoteId: string) => void
  /** Site time zone for the pre-filled date (today there); defaults to the platform site. */
  siteTimezone?: string
}

function CreditDateField({
  value,
  onChange,
  invoiceDate,
  latestDate,
  beforeInvoice,
  minDate,
  note,
  invalid,
}: {
  value: string
  onChange: (value: string) => void
  invoiceDate: string
  latestDate: string
  beforeInvoice: boolean
  minDate: string | undefined
  /** Days closed for this person, shown at the field. */
  note: BookingDayNote | null
  invalid: boolean
}) {
  const { t } = useTranslation('finance')
  const ownIssue = invalid && !note?.refused
  return (
    <div className="space-y-2">
      <Label htmlFor="credit-date">{t('creditNotes.createDialog.creditDate')}</Label>
      <DateField
        id="credit-date"
        minDate={minDate}
        maxDate={latestDate}
        value={value}
        aria-invalid={invalid}
        aria-describedby={invalid || note ? 'credit-date-hint' : undefined}
        onChange={onChange}
      />
      {ownIssue ? (
        <p id="credit-date-hint" role="alert" className="text-xs text-destructive">
          {beforeInvoice
            ? t('creditNotes.createDialog.beforeInvoiceDateHint', { date: formatDateShort(invoiceDate) })
            : t('creditNotes.createDialog.futureDateHint')}
        </p>
      ) : (
        <BookingDayText id="credit-date-hint" note={note} />
      )}
    </div>
  )
}

/** Credit date state of the dialog: pre-filled with today, checked against invoice date, today and the closed days. */
function useCreditDate(open: boolean, invoice: Invoice, siteTimezone: string) {
  const invoiceDate = invoice.date.slice(0, 10)
  const knownLock = useBookingLock({ invoiceId: invoice.id }, open)
  const [date, setDate] = React.useState(() => defaultCreditNoteDate(invoiceDate, siteTimezone))
  const [refused, setRefusedLock] = React.useState<BookingLock | null>(null)
  React.useEffect(() => {
    if (!open) return
    setDate(defaultCreditNoteDate(invoiceDate, siteTimezone))
    setRefusedLock(null)
  }, [invoiceDate, open, siteTimezone])

  const beforeInvoice = isBeforeDateInput(date, invoiceDate)
  // The invoice date was set in the site time zone, so it is never in the future for the API even when the
  // browser-local today is still the day before.
  const latestDate = latestNotFutureDateInput(defaultCreditNoteDate(invoiceDate, siteTimezone))
  const note = bookingDayNote(date, lockOfDay(date, refused, knownLock), invoiceDate)
  return {
    date,
    setDate,
    setRefusedLock,
    invoiceDate,
    latestDate,
    beforeInvoice,
    minDate: firstBookableDay(invoiceDate, knownLock),
    note,
    invalid: isAfterDateInput(date, latestDate) || beforeInvoice || Boolean(note?.refused),
  }
}

/** Nothing left to refund (e.g. only +50 and -50 remain): no draft can be created, so say so up front. */
function useNothingLeftToCredit(context: { coverageStatus?: string } | undefined) {
  const { t } = useTranslation('finance')
  const reason = context?.coverageStatus === 'FULLY_CREDITED' ? t('creditNotes.createDialog.fullyCredited') : null
  return { reason }
}

function CreateDraftFooter({
  pending,
  invalid,
  creditContext,
  formReason,
  onCancel,
  onCreate,
}: {
  pending: boolean
  invalid: boolean
  /** What the fields still need before the draft can be created. */
  formReason: string | null
  creditContext: { coverageStatus?: string } | undefined
  onCancel: () => void
  onCreate: () => void
}) {
  const { t } = useTranslation('finance')
  const nothingLeft = useNothingLeftToCredit(creditContext)
  const reason = nothingLeft.reason ?? formReason
  return (
    <>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          {t('actions.cancel')}
        </Button>
        <Button
          onClick={onCreate}
          disabled={pending || invalid || reason !== null}
          aria-describedby={disabledReasonDescribedBy('credit-create-blocked', reason)}
        >
          {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {t('actions.createDraft')}
        </Button>
      </DialogFooter>
      <DisabledReason id="credit-create-blocked" reason={reason} className="text-right" />
    </>
  )
}

export function CreateCreditNoteDialog({
  invoice,
  open,
  onOpenChange,
  onCreated,
  siteTimezone = DEFAULT_SITE_TIMEZONE,
}: CreateCreditNoteDialogProps) {
  const { t } = useTranslation('finance')
  React.useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const createMutation = useCreateCreditNote()
  const { data: creditContext, isLoading: isCreditContextLoading } =
    useInvoiceCreditContext(open ? invoice.id : '')
  const credit = useCreditDate(open, invoice, siteTimezone)
  const form = useCreditLinesForm(invoice, open, creditContext, isCollectiveInvoice(invoice))

  const handleCreate = async () => {
    if (credit.invalid) return
    if (!form.guard.check()) return

    try {
      const creditNote = await createMutation.mutateAsync({
        invoiceId: invoice.id,
        payload: { date: credit.date, ...form.payload() },
      })
      toast.success(t('creditNotes.createDialog.toast.created'))
      onOpenChange(false)
      onCreated(creditNote.id)
    } catch (error: unknown) {
      const refused = refusedLock(error)
      credit.setRefusedLock(refused)
      // The field hint names the lock day, so the toast would only repeat it.
      if (!refused) toast.error(getErrorMessage(error, t('creditNotes.createDialog.toast.createFailed')))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" fullScreenOnPhone>
        <DialogHeader>
          <DialogTitle>{t('creditNotes.createDialog.title')}</DialogTitle>
          <div className="flex items-center gap-2">
            <DialogDescription>
              {t('creditNotes.createDialog.description', {
                invoiceNumber: invoice.invoice_number ?? invoice.id.slice(0, 8),
              })}
            </DialogDescription>
            <InfoHint label={t('creditNotes.createDialog.infoLabel')} data-testid="credit-note-dialog-hint">
              {t('creditNotes.createDialog.infoText')}
            </InfoHint>
          </div>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <CreditDateField
            value={credit.date}
            onChange={credit.setDate}
            invoiceDate={credit.invoiceDate}
            latestDate={credit.latestDate}
            beforeInvoice={credit.beforeInvoice}
            minDate={credit.minDate}
            note={credit.note}
            invalid={credit.invalid}
          />

          <CreditLinesFields
            invoice={invoice}
            form={form}
            isCreditContextLoading={isCreditContextLoading}
            autoFocusReason={credit.date !== ''}
            withTotalDiscount
          />
        </div>

        {/* Pinned below the scrolling body, so the sum stays in view (AUT-2953). */}
        <DialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
          <CreditPreview invoice={invoice} form={form} remainingLines={creditContext?.remainingLines} />
          <CreateDraftFooter
            pending={createMutation.isPending}
            invalid={credit.invalid}
            creditContext={creditContext}
            formReason={form.causeMissing ? t('creditNotes.createDialog.cause.missing') : form.amount.blockReason}
            onCancel={() => onOpenChange(false)}
            onCreate={guardDateSave(handleCreate)}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
