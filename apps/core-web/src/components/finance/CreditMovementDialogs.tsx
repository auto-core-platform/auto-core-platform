import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  type CreditOffsetCandidate,
  useCreditOffsetCandidates,
  useOffsetCredit,
  usePayoutCredit,
  useReverseCreditMovement,
} from '@/api/useCreditMovements'
import { Button } from '@/components/ui/button'
import { type BookingLock, useBookingLock } from '@/api/usePostingLock'
import { BookingDateField } from '@/features/posting-date/BookingDateField'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { todayInputValue } from '@/lib/date-utils'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { creditBlocker, suggestedCreditAmount } from './credit-movement-form'
import { PayoutWayFields, payoutWayBlocker, payoutWayInput, usePayoutWay } from './credit-payout-way'
import { ReasonDialog } from './TransferPaymentDialogs'
import { parseTransferAmount, TRANSFER_REFERENCE_MAX_LENGTH } from './transfer-payment-form'
import { guardDateSave } from '@/components/ui/date-guard'

type Props = {
  invoiceId: string
  /** Customer credit of this invoice: the cap and the prefilled amount. */
  credit: number
  open: boolean
  onOpenChange: (open: boolean) => void
}

type DateAmountProps = {
  amountId: string
  date: string
  today: string
  onDate: (value: string) => void
  amount: string
  onAmount: (value: string) => void
  lock: BookingLock | undefined
}

/** Booking date (not in the future) and amount: the two fields both credit dialogs share. */
function DateAmountFields({ amountId, date, today, onDate, amount, onAmount, lock }: DateAmountProps) {
  const { t } = useTranslation('finance')
  return (
    <>
      <div className="space-y-1">
        <Label className={REQUIRED_LABEL_CLASS}>{t('settlement.credit.date')}</Label>
        <BookingDateField value={date} onChange={onDate} maxDate={today} lock={lock} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={amountId} className={REQUIRED_LABEL_CLASS}>
          {t('settlement.credit.amount')}
        </Label>
        <Input
          id={amountId}
          className="min-h-11"
          inputMode="decimal"
          aria-required
          value={amount}
          onChange={(event) => onAmount(event.target.value)}
        />
      </div>
    </>
  )
}

function SubmitFooter({
  label,
  disabled,
  reasonId,
  reason,
  onClick,
}: {
  label: string
  disabled: boolean
  reasonId: string
  reason: string | null
  onClick: () => void
}) {
  return (
    <DialogFooter className="max-sm:flex-col max-sm:items-stretch">
      <div className="flex flex-col gap-1 sm:items-end">
        <Button
          className="min-h-11"
          disabled={disabled}
          aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
          onClick={onClick}
        >
          {label}
        </Button>
        <DisabledReason id={reasonId} reason={reason} />
      </div>
    </DialogFooter>
  )
}

/** "Auszahlung erfassen": value date, amount (prefilled with the credit) and a short reference (AUT-2945). */
export function PayoutCreditDialog({ invoiceId, credit, open, onOpenChange }: Props) {
  const { t } = useTranslation('finance')
  const ids = { amount: useId(), reference: useId(), reason: useId() }
  const today = todayInputValue()
  const [date, setDate] = useState(today)
  const [amount, setAmount] = useState<string | null>(null)
  const [reference, setReference] = useState('')
  const payout = usePayoutCredit(invoiceId)
  const shownAmount = amount ?? credit.toFixed(2)
  const way = usePayoutWay(invoiceId, open)
  const lock = useBookingLock({ invoiceId }, open)
  const blocker =
    creditBlocker('payout', { date, amount: shownAmount, reference }, today, credit) ??
    payoutWayBlocker(way.values, way.options, today)
  const reason = blocker ? t(`settlement.credit.disabled.${blocker}`) : null

  const submit = () => {
    const parsed = parseTransferAmount(shownAmount)
    if (blocker || !parsed) return
    payout.mutate(
      { bookingDate: date, amount: parsed, reference: reference.trim(), ...payoutWayInput(way.values, way.options) },
      {
        onSuccess: () => {
          toast.success(t('settlement.credit.payoutRecorded'))
          setAmount(null)
          setReference('')
          way.reset()
          onOpenChange(false)
        },
        onError: (error) => toast.error(getErrorMessage(error, t('settlement.credit.payoutFailed'))),
      },
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto max-sm:max-w-[calc(100vw-2rem)]">
        <DialogHeader>
          <DialogTitle>{t('settlement.credit.payoutTitle')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t('settlement.credit.available', { amount: formatCurrency(credit) })}
          </p>
          <DateAmountFields
            amountId={ids.amount}
            date={date}
            today={today}
            onDate={setDate}
            amount={shownAmount}
            onAmount={setAmount}
            lock={lock}
          />
          <PayoutWayFields form={way} today={today} />
          <div className="space-y-1">
            <div className="flex items-center gap-1">
              <Label htmlFor={ids.reference} className={REQUIRED_LABEL_CLASS}>
                {t('settlement.credit.reference')}
              </Label>
              <InfoHint label={t('settlement.credit.hintLabel')}>{t('settlement.credit.referenceHint')}</InfoHint>
            </div>
            <Input
              id={ids.reference}
              className="min-h-11"
              maxLength={TRANSFER_REFERENCE_MAX_LENGTH}
              aria-required
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </div>
        </div>
        <SubmitFooter
          label={t('settlement.credit.payoutSubmit')}
          disabled={Boolean(blocker) || payout.isPending}
          reasonId={ids.reason}
          reason={reason}
          onClick={guardDateSave(submit)}
        />
      </DialogContent>
    </Dialog>
  )
}

function CandidateStatus({
  state,
  count,
}: {
  state: { isLoading: boolean; isError: boolean }
  count: number
}) {
  const { t } = useTranslation('finance')
  if (state.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t('settlement.credit.loadFailed')}
      </p>
    )
  }
  if (state.isLoading || count > 0) return null
  return (
    <p className="text-sm text-muted-foreground" data-testid="credit-no-targets">
      {t('settlement.credit.noTargets')}
    </p>
  )
}

function TargetSelect({
  id,
  value,
  list,
  onChange,
}: {
  id: string
  value: string
  list: CreditOffsetCandidate[]
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('finance')
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>
        {t('settlement.credit.target')}
      </Label>
      <select
        id={id}
        aria-required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-11 w-full rounded-md border bg-background px-3 text-base md:text-sm"
      >
        <option value="">–</option>
        {list.map((candidate) => (
          <option key={candidate.invoiceId} value={candidate.invoiceId}>
            {t('settlement.credit.targetOutstanding', {
              number: candidate.invoiceNumber ?? candidate.invoiceId.slice(0, 8),
              amount: formatCurrency(Number(candidate.outstanding)),
            })}
          </option>
        ))}
      </select>
    </div>
  )
}

/** State, limits and submit of the offset dialog: the amount follows the chosen invoice (AUT-2945). */
function useOffsetForm({ invoiceId, credit, open, onOpenChange }: Props) {
  const { t } = useTranslation('finance')
  const today = todayInputValue()
  const [date, setDate] = useState(today)
  const [targetId, setTargetId] = useState('')
  const [amount, setAmount] = useState<string | null>(null)
  const candidates = useCreditOffsetCandidates(invoiceId, open)
  const offset = useOffsetCredit(invoiceId)
  const list = candidates.data ?? []
  const targetOutstanding = Number(list.find((candidate) => candidate.invoiceId === targetId)?.outstanding ?? NaN)
  const outstanding = Number.isNaN(targetOutstanding) ? undefined : targetOutstanding
  const shownAmount = amount ?? suggestedCreditAmount(credit, outstanding)
  const limit = Math.min(credit, outstanding ?? credit)
  const blocker = creditBlocker('offset', { date, amount: shownAmount, targetId }, today, limit)

  const submit = () => {
    const parsed = parseTransferAmount(shownAmount)
    if (blocker || !parsed) return
    offset.mutate(
      { bookingDate: date, amount: parsed, targetInvoiceId: targetId },
      {
        onSuccess: () => {
          toast.success(t('settlement.credit.offsetRecorded'))
          setAmount(null)
          setTargetId('')
          onOpenChange(false)
        },
        onError: (error) => toast.error(getErrorMessage(error, t('settlement.credit.offsetFailed'))),
      },
    )
  }

  return {
    today,
    date,
    setDate,
    targetId,
    selectTarget: (value: string) => {
      setTargetId(value)
      setAmount(null)
    },
    setAmount,
    shownAmount,
    candidates,
    list,
    empty: !candidates.isLoading && !candidates.isError && list.length === 0,
    blockerKey: blocker,
    pending: offset.isPending,
    submit,
  }
}

/** "Mit Rechnung verrechnen": open invoices of the customer; the amount follows the choice (AUT-2945). */
export function OffsetCreditDialog(props: Props) {
  const { t } = useTranslation('finance')
  const ids = { target: useId(), amount: useId(), reason: useId() }
  const form = useOffsetForm(props)
  const lock = useBookingLock({ invoiceId: props.invoiceId }, props.open)
  const reason = form.blockerKey ? t(`settlement.credit.disabled.${form.blockerKey}`) : null
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-sm:max-w-[calc(100vw-2rem)]">
        <DialogHeader>
          <DialogTitle>{t('settlement.credit.offsetTitle')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t('settlement.credit.available', { amount: formatCurrency(props.credit) })}
          </p>
          <CandidateStatus state={form.candidates} count={form.list.length} />
          {form.empty ? null : (
            <>
              <TargetSelect id={ids.target} value={form.targetId} list={form.list} onChange={form.selectTarget} />
              <DateAmountFields
                amountId={ids.amount}
                date={form.date}
                today={form.today}
                onDate={form.setDate}
                amount={form.shownAmount}
                onAmount={form.setAmount}
                lock={lock}
              />
            </>
          )}
        </div>
        {form.empty ? null : (
          <SubmitFooter
            label={t('settlement.credit.offsetSubmit')}
            disabled={Boolean(form.blockerKey) || form.pending}
            reasonId={ids.reason}
            reason={reason}
            onClick={guardDateSave(form.submit)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Reverses a credit payout or offset; the reason is required. */
export function ReverseCreditDialog({
  invoiceId,
  paymentId,
  onClose,
}: {
  invoiceId: string
  paymentId: string | null
  onClose: () => void
}) {
  const { t } = useTranslation('finance')
  const reverse = useReverseCreditMovement(invoiceId)
  return (
    <ReasonDialog
      key={paymentId ?? 'none'}
      open={paymentId !== null}
      title={t('settlement.credit.reverseTitle')}
      pending={reverse.isPending}
      onClose={onClose}
      onSubmit={(reason) => {
        if (!paymentId) return
        reverse.mutate(
          { paymentId, reason },
          {
            onSuccess: () => {
              toast.success(t('settlement.credit.reversed'))
              onClose()
            },
            onError: (error) => toast.error(getErrorMessage(error, t('settlement.credit.reverseFailed'))),
          },
        )
      }}
    />
  )
}
