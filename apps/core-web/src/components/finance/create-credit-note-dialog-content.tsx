import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { Invoice } from '@/api/types'
import {
  useCreateCreditNote,
  useInvoiceCreditContext,
} from '@/api/useCreditNotes'
import { CreditBalanceHint } from '@/components/finance/credit-note-balance-hint'
import { CreateCreditNoteAmountLinesTable } from '@/components/finance/create-credit-note-amount-lines-table'
import { CreateCreditNoteDiscountField } from '@/components/finance/create-credit-note-discount-field'
import { CreateCreditNotePartialLinesTable } from '@/components/finance/create-credit-note-partial-lines-table'
import { useCreditDiscount } from '@/components/finance/use-credit-discount'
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
import { DateField } from '@/components/ui/date-field'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { isAfterDateInput, isBeforeDateInput, latestNotFutureDateInput } from '@/lib/date-utils'
import { sumGross, sumPartialPreview } from '@/lib/credit-note-amounts'
import { DEFAULT_SITE_TIMEZONE, defaultCreditNoteDate, isCreditDateLocked, readFiscalLockDay } from '@/lib/credit-note-date'
import { formatDateShort, formatIsoDateOnlyLocalized } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { toApiDecimalString } from '@/lib/decimal-input'
import { getErrorMessage } from '@/lib/error-utils'
import {
  parseCreditQuantity,
  validateCreditQuantity,
  type CreditQuantityValidation,
} from '@/lib/credit-note-quantity'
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

type DialogMode = 'FULL' | 'PARTIAL' | 'AMOUNT'

type PartialLineState = {
  originalItemId: string
  description: string
  remainingQuantity: string
  quantity: string
  unitPrice: string
  remainingGross: string
  remainingNet?: string
  remainingTax?: string
  originalQuantity?: string
  originalNet?: string
  originalTax?: string
}

/** True when quantities are typed on negative lines only: such a credit would charge the customer, so it is blocked. */
function onlyNegativeLinesSelected(lines: PartialLineState[]): boolean {
  const typed = lines.filter((line) => parseCreditQuantity(toApiDecimalString(line.quantity)) !== null)
  return typed.length > 0 && typed.every((line) => Number(line.remainingNet) < 0)
}

/** Expected gross credit shown before the draft is created; hidden until the credit context is loaded. */
function CreditPreview({
  invoice,
  mode,
  remainingLines,
  partialLines,
  partialLineErrors,
  amountGross,
}: {
  invoice: Invoice
  mode: DialogMode
  remainingLines: Array<{ remainingGross: string }> | undefined
  partialLines: PartialLineState[]
  partialLineErrors: Map<string, CreditQuantityValidation>
  amountGross: number
}) {
  const { t } = useTranslation('finance')
  if (!remainingLines) return null
  const gross =
    mode === 'FULL'
      ? sumGross(remainingLines)
      : mode === 'AMOUNT'
        ? amountGross
        : sumPartialPreview(partialLines, partialLineErrors)

  return (
    <div className="space-y-1">
      <p className="text-sm font-semibold" data-testid="credit-note-preview-gross">
        {t('creditNotes.createDialog.previewGross', { amount: formatCurrency(gross) })}
      </p>
      <CreditBalanceHint invoice={invoice} previewGross={gross} />
    </div>
  )
}

type CreatePayloadInput = {
  mode: DialogMode
  date: string
  reason: string
  amountLines: Array<{ originalItemId: string; netAmount?: string; quantity?: string }>
  quantityLines: Array<{ originalItemId: string; quantity: string }>
}

/** Request body of the draft: amount credits and quantity credits are both `PARTIAL` on the API. */
function buildCreatePayload({ mode, date, reason, amountLines, quantityLines }: CreatePayloadInput) {
  const lines = mode === 'AMOUNT' ? amountLines : mode === 'PARTIAL' ? quantityLines : undefined
  return { date, reason: reason.trim(), mode: mode === 'AMOUNT' ? ('PARTIAL' as const) : mode, lines }
}

/** First reason that blocks creating the draft; null when the form may be submitted. */
function submitBlocker(
  reason: string,
  mode: DialogMode,
  selectedCount: number,
  invalidCount: number,
  negativeOnly: boolean,
): SubmitBlocker | null {
  if (!reason.trim()) return 'reason'
  if (mode === 'FULL') return null
  if (mode === 'PARTIAL' && negativeOnly) return 'negativeOnly'
  const [required, fix] = mode === 'AMOUNT' ? (['amountRequired', 'fixAmounts'] as const) : (['partialRequired', 'fixQuantities'] as const)
  if (selectedCount === 0) return required
  return invalidCount > 0 ? fix : null
}

function ReasonField({
  inputRef,
  value,
  invalid,
  dateFilled,
  onChange,
}: {
  inputRef: React.Ref<HTMLInputElement>
  value: string
  invalid: boolean
  /** The date is already filled, so the first field that needs input is the reason. */
  dateFilled: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('finance')
  return (
    <>
      <Label htmlFor="credit-reason" className="after:ml-0.5 after:text-destructive after:content-['*']">
        {t('columns.reason')}
      </Label>
      <Input
        id="credit-reason"
        ref={inputRef}
        value={value}
        data-dialog-autofocus={dateFilled ? true : undefined}
        aria-required
        aria-invalid={invalid}
        aria-describedby={invalid ? 'credit-reason-error' : undefined}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t('creditNotes.createDialog.reasonPlaceholder')}
      />
      {invalid ? (
        <p id="credit-reason-error" role="alert" className="text-xs text-destructive">
          {t('creditNotes.createDialog.toast.reasonRequired')}
        </p>
      ) : null}
    </>
  )
}

function QuantityError({
  blocker,
  errorRef,
}: {
  blocker: Exclude<SubmitBlocker, 'reason'> | null
  errorRef: React.Ref<HTMLParagraphElement>
}) {
  const { t } = useTranslation('finance')
  if (!blocker) return null
  return (
    <p ref={errorRef} tabIndex={-1} role="alert" className="text-xs text-destructive">
      {t(`creditNotes.createDialog.toast.${blocker}`)}
    </p>
  )
}

type SubmitBlocker = 'reason' | 'negativeOnly' | 'partialRequired' | 'fixQuantities' | 'amountRequired' | 'fixAmounts'

/** Which submit blocker is shown inline, plus the refs to move focus to its message. */
function useSubmitGuard(
  open: boolean,
  reason: string,
  mode: DialogMode,
  selectedCount: number,
  invalidCount: number,
  negativeOnly: boolean,
) {
  const [submitError, setSubmitError] = React.useState<SubmitBlocker | null>(null)
  const reasonRef = React.useRef<HTMLInputElement>(null)
  const quantityErrorRef = React.useRef<HTMLParagraphElement>(null)
  React.useEffect(() => {
    if (open) setSubmitError(null)
  }, [open])
  const liveBlocker = submitBlocker(reason, mode, selectedCount, invalidCount, negativeOnly)
  const reasonInvalid = submitError === 'reason' && liveBlocker === 'reason'
  const quantityError = submitError !== 'reason' && liveBlocker === submitError ? liveBlocker : null
  /** True when submitting may go ahead; otherwise shows the blocker inline and focuses it. */
  const check = () => {
    setSubmitError(liveBlocker)
    if (!liveBlocker) return true
    window.setTimeout(() => (liveBlocker === 'reason' ? reasonRef : quantityErrorRef).current?.focus(), 0)
    return false
  }
  return { reasonRef, quantityErrorRef, reasonInvalid, quantityError, check }
}

function CreditDateField({
  value,
  onChange,
  invoiceDate,
  latestDate,
  beforeInvoice,
  lockedDay,
  invalid,
}: {
  value: string
  onChange: (value: string) => void
  invoiceDate: string
  latestDate: string
  beforeInvoice: boolean
  /** Lock day the API reported for the entered date, shown at the field. */
  lockedDay: string | null
  invalid: boolean
}) {
  const { t, i18n } = useTranslation('finance')
  return (
    <div className="space-y-2">
      <Label htmlFor="credit-date">{t('creditNotes.createDialog.creditDate')}</Label>
      <DateField
        id="credit-date"
        minDate={invoiceDate}
        maxDate={latestDate}
        value={value}
        aria-invalid={invalid}
        aria-describedby={invalid ? 'credit-date-hint' : undefined}
        onChange={onChange}
      />
      {invalid ? (
        <p id="credit-date-hint" role="alert" className="text-xs text-destructive">
          {lockedDay
            ? t('creditNotes.createDialog.lockedDateHint', { date: formatIsoDateOnlyLocalized(lockedDay, i18n.language) })
            : beforeInvoice
              ? t('creditNotes.createDialog.beforeInvoiceDateHint', { date: formatDateShort(invoiceDate) })
              : t('creditNotes.createDialog.futureDateHint')}
        </p>
      ) : null}
    </div>
  )
}

function CorrectionTypeField({
  mode,
  onChange,
  marginScheme,
}: {
  mode: DialogMode
  onChange: (mode: DialogMode) => void
  /** Differenzbesteuerung: full credit or gross price reduction; quantities cannot be split (AUT-2947). */
  marginScheme: boolean
}) {
  const { t } = useTranslation('finance')
  return (
    <div className="space-y-2">
      <Label>{t('creditNotes.createDialog.correctionType')}</Label>
      <Select value={mode} onValueChange={(value: DialogMode) => onChange(value)}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="FULL">{t('creditNotes.createDialog.modeFull')}</SelectItem>
          {marginScheme ? null : <SelectItem value="PARTIAL">{t('creditNotes.createDialog.modePartial')}</SelectItem>}
          <SelectItem value="AMOUNT">{t('creditNotes.createDialog.modeAmount')}</SelectItem>
        </SelectContent>
      </Select>
      {marginScheme && <p className="text-xs text-muted-foreground">{t('creditNotes.createDialog.marginSchemeHint')}</p>}
    </div>
  )
}

/** Credit date state of the dialog: pre-filled with today, checked against invoice date, today and a reported lock. */
function useCreditDate(open: boolean, invoiceDate: string, siteTimezone: string) {
  const [date, setDate] = React.useState(() => defaultCreditNoteDate(invoiceDate, siteTimezone))
  const [lockDay, setLockDay] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!open) return
    setDate(defaultCreditNoteDate(invoiceDate, siteTimezone))
    setLockDay(null)
  }, [invoiceDate, open, siteTimezone])

  const beforeInvoice = isBeforeDateInput(date, invoiceDate)
  // The invoice date was set in the site time zone, so it is never in the future for the API even when the
  // browser-local today is still the day before.
  const latestDate = latestNotFutureDateInput(defaultCreditNoteDate(invoiceDate, siteTimezone))
  const locked = isCreditDateLocked(date, lockDay)
  return {
    date,
    setDate,
    setLockDay,
    invoiceDate,
    latestDate,
    beforeInvoice,
    lockedDay: locked ? lockDay : null,
    invalid: isAfterDateInput(date, latestDate) || beforeInvoice || locked,
  }
}

/** Invoice lines that still have a quantity and a (positive or negative) net left; negative lines are listed too. */
function buildPartialLines(
  items: Invoice['items'],
  remainingLines: NonNullable<ReturnType<typeof useInvoiceCreditContext>['data']>['remainingLines'],
): PartialLineState[] {
  const remainingByItemId = new Map(remainingLines.map((line) => [line.originalItemId, line]))
  return items.flatMap((item): PartialLineState[] => {
    const remaining = remainingByItemId.get(item.id)
    if (!remaining || Number(remaining.remainingQuantity) <= 0 || Number(remaining.remainingNet) === 0) return []
    return [
      {
        originalItemId: item.id,
        description: item.description,
        remainingQuantity: remaining.remainingQuantity,
        quantity: '',
        unitPrice: item.unit_price,
        remainingGross: remaining.remainingGross,
        remainingNet: remaining.remainingNet,
        remainingTax: remaining.remainingTax,
        originalQuantity: remaining.originalQuantity,
        originalNet: remaining.originalNet,
        originalTax: remaining.originalTax,
      },
    ]
  })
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
  discountReason,
  onCancel,
  onCreate,
}: {
  pending: boolean
  invalid: boolean
  discountReason: string | null
  creditContext: { coverageStatus?: string } | undefined
  onCancel: () => void
  onCreate: () => void
}) {
  const { t } = useTranslation('finance')
  const nothingLeft = useNothingLeftToCredit(creditContext)
  const reason = nothingLeft.reason ?? discountReason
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
  const isMarginScheme = invoice.tax_mode === 'MARGIN_SCHEME'
  const [mode, setMode] = React.useState<DialogMode>('FULL')
  const credit = useCreditDate(open, invoice.date.slice(0, 10), siteTimezone)
  const [reason, setReason] = React.useState('')
  const [partialLines, setPartialLines] = React.useState<PartialLineState[]>([])

  React.useEffect(() => {
    if (!open) return
    setMode('FULL')
    setReason('')
    setPartialLines([])
  }, [invoice.date, open])

  React.useEffect(() => {
    if (!open || mode !== 'PARTIAL' || !creditContext) return

    setPartialLines(buildPartialLines(invoice.items, creditContext.remainingLines))
  }, [creditContext, invoice.items, mode, open])

  const partialLineErrors = React.useMemo(() => {
    if (mode !== 'PARTIAL') return new Map<string, CreditQuantityValidation>()

    const errors = new Map<string, CreditQuantityValidation>()
    partialLines.forEach((line) => {
      if (!line.quantity.trim()) return
      const error = validateCreditQuantity(line.quantity, line.remainingQuantity)
      if (error) {
        errors.set(line.originalItemId, error)
      }
    })
    return errors
  }, [mode, partialLines])

  const selectedPartialLines = partialLines
    .map((line) => ({
      originalItemId: line.originalItemId,
      quantity: toApiDecimalString(line.quantity),
    }))
    .filter((line) => parseCreditQuantity(line.quantity) !== null)

  const amount = useCreditDiscount(invoice.id, open, mode === 'AMOUNT', creditContext, invoice.items, isMarginScheme)
  const isAmountMode = mode === 'AMOUNT'
  const guard = useSubmitGuard(
    open,
    reason,
    mode,
    isAmountMode ? amount.selectedCount : selectedPartialLines.length,
    isAmountMode ? amount.errors.size : partialLineErrors.size,
    onlyNegativeLinesSelected(partialLines),
  )

  const handleCreate = async () => {
    if (credit.invalid) return
    if (!guard.check()) return

    try {
      const creditNote = await createMutation.mutateAsync({
        invoiceId: invoice.id,
        payload: buildCreatePayload({
          mode,
          date: credit.date,
          reason,
          amountLines: amount.apiLines,
          quantityLines: selectedPartialLines,
        }),
      })
      toast.success(t('creditNotes.createDialog.toast.created'))
      onOpenChange(false)
      onCreated(creditNote.id)
    } catch (error: unknown) {
      const lockDay = readFiscalLockDay(error)
      credit.setLockDay(lockDay)
      // The field hint names the lock day, so the toast would only repeat it.
      if (!lockDay) toast.error(getErrorMessage(error, t('creditNotes.createDialog.toast.createFailed')))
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
            lockedDay={credit.lockedDay}
            invalid={credit.invalid}
          />

          <div className="space-y-2">
            <ReasonField inputRef={guard.reasonRef} value={reason} invalid={guard.reasonInvalid} dateFilled={credit.date !== ''} onChange={setReason} />
          </div>

          <CorrectionTypeField mode={mode} onChange={setMode} marginScheme={isMarginScheme} />

          {mode === 'PARTIAL' ? (
            <CreateCreditNotePartialLinesTable
              isCreditContextLoading={isCreditContextLoading}
              partialLines={partialLines}
              partialLineErrors={partialLineErrors}
              onPartialLinesChange={setPartialLines}
            />
          ) : null}
          {isAmountMode ? (
            <>
              {/* The server spreads no total discount on a margin-scheme invoice. */}
              {isMarginScheme ? null : <CreateCreditNoteDiscountField total={amount.total} />}
              <CreateCreditNoteAmountLinesTable
                isCreditContextLoading={isCreditContextLoading}
                lines={amount.lines}
                gross={isMarginScheme}
                errors={amount.errors}
                onLineChange={amount.editLine}
              />
            </>
          ) : null}
          <QuantityError blocker={guard.quantityError} errorRef={guard.quantityErrorRef} />
        </div>

        {/* Pinned below the scrolling body, so the sum stays in view (AUT-2953). */}
        <DialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
          <CreditPreview
            invoice={invoice}
            mode={mode}
            remainingLines={creditContext?.remainingLines}
            partialLines={partialLines}
            partialLineErrors={partialLineErrors}
            amountGross={amount.previewGross}
          />
          <CreateDraftFooter
            pending={createMutation.isPending}
            invalid={credit.invalid}
            creditContext={creditContext}
            discountReason={amount.blockReason}
            onCancel={() => onOpenChange(false)}
            onCreate={guardDateSave(handleCreate)}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
