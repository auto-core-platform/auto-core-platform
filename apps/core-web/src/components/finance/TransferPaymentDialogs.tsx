import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useRecordTransferPayment,
  useReverseExternalSettlement,
  useReverseTransferPayment,
} from '@/api/useTransferPayments'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { todayInputValue } from '@/lib/date-utils'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import {
  parseTransferAmount,
  TRANSFER_REFERENCE_MAX_LENGTH,
  transferAmountPrefill,
  transferBlocker,
} from './transfer-payment-form'
import { ReversalDateField } from './reversal-date-field'
import { chosenReversalDate } from './reversal-date'
import { guardDateSave } from '@/components/ui/date-guard'
import { getFieldIssueMessage } from '@/api/api-error'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { PaymentWarningDialog } from './PaymentWarningDialog'
import { readPaymentWarnings, type PaymentWarning } from './payment-checks'
import { useSingleFlight } from '@/components/workshop/use-single-flight'

type RecordProps = {
  invoiceId: string
  outstanding: number | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
  /** AUT-4600: the money comes from the bank that finances the sale, not from the customer. */
  fromFinancer?: boolean
}

/** "Überweisung erfassen": value date, amount up to the open rest and a short reference (AUT-2640). */
export function RecordTransferDialog({ invoiceId, outstanding, open, onOpenChange, fromFinancer }: RecordProps) {
  const { t } = useTranslation('finance')
  const ids = { amount: useId(), reference: useId(), reason: useId(), dateError: useId() }
  const [warnings, setWarnings] = useState<PaymentWarning[] | null>(null)
  const today = todayInputValue()
  const [date, setDate] = useState(today)
  const [typedAmount, setAmount] = useState<string | null>(null)
  const amount = typedAmount ?? transferAmountPrefill(outstanding)
  const [reference, setReference] = useState('')
  const record = useRecordTransferPayment(invoiceId)
  const blocker = transferBlocker({ date, amount, reference }, today, outstanding)
  const reason = blocker ? t(`settlement.transfer.disabled.${blocker}`) : null

  const flight = useSingleFlight()
  const dateError = date > today ? getFieldIssueMessage('TRANSFER_DATE_IN_FUTURE') : null

  const submit = (confirmWarnings = false) => {
    const parsed = parseTransferAmount(amount)
    if (blocker || !parsed || flight.isBusy()) return
    void flight.run(async () => {
      try {
        await record.mutateAsync({
          bookingDate: date,
          amount: parsed,
          reference: reference.trim(),
          ...(fromFinancer ? { fromFinancer } : {}),
          ...(confirmWarnings ? { confirmWarnings } : {}),
        })
      } catch (error) {
        const asked = readPaymentWarnings(error)
        if (asked) setWarnings(asked)
        else toast.error(getErrorMessage(error, t('settlement.transfer.failed')))
        return
      }
      toast.success(t('settlement.transfer.recorded'))
      setAmount(null)
      setReference('')
      onOpenChange(false)
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-sm:max-w-[calc(100vw-2rem)]">
        <DialogHeader>
          <DialogTitle>{t('settlement.transfer.title')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {outstanding !== undefined ? (
            <p className="text-sm text-muted-foreground">
              {t('settlement.transfer.outstanding', { amount: formatCurrency(outstanding) })}
            </p>
          ) : null}
          <div className="space-y-1">
            <Label className={REQUIRED_LABEL_CLASS}>{t('settlement.transfer.date')}</Label>
            <DateField value={date} onChange={setDate} maxDate={today} {...fieldInvalidProps(ids.dateError, dateError)} />
            <FieldError id={ids.dateError} message={dateError} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={ids.amount} className={REQUIRED_LABEL_CLASS}>{t('settlement.transfer.amount')}</Label>
            <Input
              id={ids.amount}
              className="min-h-11"
              inputMode="decimal"
              aria-required
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
            />
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-1">
              <Label htmlFor={ids.reference} className={REQUIRED_LABEL_CLASS}>{t('settlement.transfer.reference')}</Label>
              <InfoHint label={t('settlement.transfer.hintLabel')}>{t('settlement.transfer.referenceHint')}</InfoHint>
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
        <DialogFooter className="max-sm:flex-col max-sm:items-stretch">
          <div className="flex flex-col gap-1 sm:items-end">
            <Button
              className="min-h-11"
              disabled={Boolean(blocker) || record.isPending}
              aria-describedby={disabledReasonDescribedBy(ids.reason, reason)}
              onClick={guardDateSave(() => submit())}
            >
              {t('settlement.transfer.submit')}
            </Button>
            <DisabledReason id={ids.reason} reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
      <PaymentWarningDialog
        warnings={warnings}
        onCancel={() => setWarnings(null)}
        onConfirm={() => {
          setWarnings(null)
          submit(true)
        }}
      />
    </Dialog>
  )
}

type ReasonDialogProps = {
  open: boolean
  title: string
  pending: boolean
  onClose: () => void
  /** Called with the trimmed, non-empty reason. */
  onSubmit: (reason: string) => void
  hint?: { label: string; text: string }
  /** Names the record being reversed, where the user may not have picked it from its row. */
  subject?: string
  /** Extra fields below the reason. */
  children?: ReactNode
}

/** Dialog that asks for a required reason before a reversal (shared by transfers and credit bookings). */
export function ReasonDialog({ open, title, pending, onClose, onSubmit, hint, subject, children }: ReasonDialogProps) {
  const { t } = useTranslation('finance')
  const ids = { reason: useId(), hint: useId() }
  const [text, setText] = useState('')
  const reason = text.trim() ? null : t('settlement.transfer.disabled.reason')

  const submit = () => {
    if (reason) return
    onSubmit(text.trim())
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="max-sm:max-w-[calc(100vw-2rem)]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="space-y-1">
          {subject ? <p className="text-sm text-muted-foreground">{subject}</p> : null}
          <div className="flex items-center gap-1">
            <Label htmlFor={ids.reason} className={REQUIRED_LABEL_CLASS}>{t('settlement.transfer.reason')}</Label>
            {hint ? <InfoHint label={hint.label}>{hint.text}</InfoHint> : null}
          </div>
          <Textarea
            id={ids.reason}
            aria-required
            maxLength={500}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        {children}
        <DialogFooter className="max-sm:flex-col max-sm:items-stretch">
          <div className="flex flex-col gap-1 sm:items-end">
            <Button
              className="min-h-11"
              variant="destructive"
              disabled={Boolean(reason) || pending}
              aria-describedby={disabledReasonDescribedBy(ids.hint, reason)}
              onClick={guardDateSave(submit)}
            >
              {t('settlement.transfer.reverseSubmit')}
            </Button>
            <DisabledReason id={ids.hint} reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type ReverseProps = {
  invoiceId: string
  paymentId: string | null
  onClose: () => void
}

type ReverseTransferProps = ReverseProps & {
  /** Booking day of the transfer: the reversal cannot be booked before it. */
  paymentDay?: string
}

/** Reverses a manual transfer; the reason is required (trimmed, not empty). */
export function ReverseTransferDialog(props: ReverseTransferProps) {
  return <ReverseTransferForm key={props.paymentId ?? 'none'} {...props} />
}

function ReverseTransferForm({ invoiceId, paymentId, paymentDay, onClose }: ReverseTransferProps) {
  const { t } = useTranslation('finance')
  const reverse = useReverseTransferPayment(invoiceId)
  const [date, setDate] = useState(todayInputValue)
  return (
    <ReasonDialog
      open={paymentId !== null}
      title={t('settlement.transfer.reverseTitle')}
      pending={reverse.isPending}
      onClose={onClose}
      onSubmit={(reason) => {
        if (!paymentId) return
        reverse.mutate(
          { paymentId, reason, reversalDate: chosenReversalDate(date) },
          {
            onSuccess: () => {
              toast.success(t('settlement.transfer.reversed'))
              onClose()
            },
            onError: (error) => toast.error(getErrorMessage(error, t('settlement.transfer.reverseFailed'))),
          },
        )
      }}
    >
      <ReversalDateField value={date} onChange={setDate} minDate={paymentDay} />
    </ReasonDialog>
  )
}

/** Storno of a cash or card payment with an external receipt; the register has to be reversed by hand (AUT-3319). */
export function ReverseExternalSettlementDialog({ invoiceId, paymentId, subject, onClose }: ReverseProps & { subject?: string }) {
  const { t } = useTranslation('finance')
  const reverse = useReverseExternalSettlement(invoiceId)
  return (
    <ReasonDialog
      key={paymentId ?? 'none'}
      open={paymentId !== null}
      title={t('settlement.externalReversal.title')}
      subject={subject}
      hint={{ label: t('settlement.externalReversal.hintLabel'), text: t('settlement.externalReversal.registerHint') }}
      pending={reverse.isPending}
      onClose={onClose}
      onSubmit={(reason) => {
        if (!paymentId) return
        reverse.mutate(
          { paymentId, reason },
          {
            onSuccess: () => {
              toast.success(t('settlement.externalReversal.reversed'))
              onClose()
            },
            onError: (error) => toast.error(getErrorMessage(error, t('settlement.externalReversal.failed'))),
          },
        )
      }}
    />
  )
}
