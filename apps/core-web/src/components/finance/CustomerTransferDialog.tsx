import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCustomerTransferCandidates, type CustomerTransferCandidate } from '@/api/useCustomerTransfer'
import { Button } from '@/components/ui/button'
import { guardDateSave } from '@/components/ui/date-guard'
import { useBookingLock } from '@/api/usePostingLock'
import { BookingDateField } from '@/features/posting-date/BookingDateField'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { todayInputValue } from '@/lib/date-utils'
import { formatCurrency, formatIsoDateOnlyLocalized } from '@/lib/format'
import {
  allocateOldestFirst,
  customerTransferBlocker,
  distributedAmount,
  toAllocations,
  type TransferShares,
} from './customer-transfer-form'
import { PaymentDeliveryNotice } from './PaymentDeliveryNotice'
import { PaymentWarningDialog } from './PaymentWarningDialog'
import { TransferAmountField, TransferReferenceField } from './transfer-fields'
import { readAmountCents } from './transfer-payment-form'
import { useCustomerTransferBooking } from './useCustomerTransferBooking'

export type PayingCustomer = { id: string; name: string }

type FieldsProps = {
  candidates: CustomerTransferCandidate[]
  customerId: string
  held: boolean
  onHold: (held: boolean) => void
  onDone: () => void
}

function ShareRow({
  candidate,
  value,
  onChange,
}: {
  candidate: CustomerTransferCandidate
  value: string
  onChange: (value: string) => void
}) {
  const { t, i18n } = useTranslation('finance')
  const id = useId()
  return (
    <li className="flex items-center justify-between gap-3 border-t py-2">
      <Label htmlFor={id} className="flex min-w-0 flex-col items-start gap-0.5">
        <span className="break-all font-medium">{candidate.invoiceNumber}</span>
        <span className="text-xs font-normal text-muted-foreground">
          {t('receivables.customerPayment.invoiceMeta', {
            date: formatIsoDateOnlyLocalized(candidate.dueDate, i18n.language),
            amount: formatCurrency(Number(candidate.outstanding)),
          })}
        </span>
      </Label>
      <Input
        id={id}
        className="min-h-11 w-28 shrink-0 text-right tabular-nums"
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
      />
    </li>
  )
}

function CustomerTransferFields({ candidates, customerId, held, onHold, onDone }: FieldsProps) {
  const { t } = useTranslation('finance')
  const reasonId = useId()
  const today = todayInputValue()
  const [date, setDate] = useState(today)
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  // Null until a share is typed; a new amount brings the proposal back.
  const [typedShares, setShares] = useState<TransferShares | null>(null)
  const shares = typedShares ?? allocateOldestFirst(amount, candidates)
  const blocker = customerTransferBlocker({ date, amount, reference, shares }, today, candidates)
  // All open invoices are of the active site, so the first one stands for their company; the server checks each.
  const lock = useBookingLock({ invoiceId: candidates[0]?.invoiceId })
  const booking = useCustomerTransferBooking(customerId, onHold, onDone)
  // An unresolved transfer is sent again as it was, whatever the form would say about it now.
  const blocked = booking.unresolved ? null : blocker
  const reason = blocked ? t(`receivables.customerPayment.disabled.${blocked}`) : null

  const submit = () => {
    if (booking.unresolved) return booking.book(booking.unresolved)
    if (blocker) return
    booking.book({
      bookingDate: date,
      amount: ((readAmountCents(amount) ?? 0) / 100).toFixed(2),
      reference: reference.trim(),
      allocations: toAllocations(shares, candidates),
    })
  }

  return (
    <>
      <fieldset className="min-w-0 space-y-3" disabled={held}>
        <TransferAmountField
          value={amount}
          onChange={(value) => {
            setAmount(value)
            setShares(null)
          }}
        />
        <div className="space-y-1">
          <Label className={REQUIRED_LABEL_CLASS}>{t('settlement.transfer.date')}</Label>
          <BookingDateField value={date} onChange={setDate} maxDate={today} lock={lock} />
        </div>
        <TransferReferenceField value={reference} onChange={setReference} />
        <ul aria-label={t('receivables.customerPayment.shares')}>
          {candidates.map((candidate) => (
            <ShareRow
              key={candidate.invoiceId}
              candidate={candidate}
              value={shares[candidate.invoiceId] ?? ''}
              onChange={(value) => setShares({ ...shares, [candidate.invoiceId]: value })}
            />
          ))}
        </ul>
        <p className="text-sm font-medium" data-testid="customer-transfer-distributed">
          {t('receivables.customerPayment.distributed', {
            sum: formatCurrency(distributedAmount(shares, candidates)),
            total: formatCurrency((readAmountCents(amount) ?? 0) / 100),
          })}
        </p>
      </fieldset>
      <PaymentDeliveryNotice phase={booking.phase} onCancel={booking.cancelQueued} />
      <DialogFooter className="max-sm:flex-col max-sm:items-stretch">
        <div className="flex flex-col gap-1 sm:items-end">
          <Button
            className="min-h-11"
            disabled={Boolean(blocked) || booking.isPending}
            aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
            onClick={guardDateSave(submit)}
            data-action-id="receivables.recordCustomerPayment"
          >
            {t('settlement.transfer.submit')}
          </Button>
          <DisabledReason id={reasonId} reason={reason} />
        </div>
      </DialogFooter>
      <PaymentWarningDialog {...booking.warningDialog} />
    </>
  )
}

function CustomerTransferBody({ customerId, onDone }: { customerId: string; onDone: () => void }) {
  const { t } = useTranslation('finance')
  const { data, isError, refetch } = useCustomerTransferCandidates(customerId)
  // The invoices as they were sent: a refetch during an unresolved transfer must not move the split.
  const [held, setHeld] = useState<CustomerTransferCandidate[] | null>(null)
  const candidates = held ?? data
  if (candidates?.length) {
    return (
      <CustomerTransferFields
        candidates={candidates}
        customerId={customerId}
        held={held !== null}
        onHold={(hold) => setHeld(hold ? candidates : null)}
        onDone={onDone}
      />
    )
  }
  if (isError) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">{t('receivables.customerPayment.loadFailed')}</p>
        <Button variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={() => void refetch()}>
          {t('receivables.customerPayment.retry')}
        </Button>
      </div>
    )
  }
  return (
    <p className="text-sm text-muted-foreground">
      {data ? t('receivables.customerPayment.empty') : t('receivables.customerPayment.loading')}
    </p>
  )
}

/** "Zahlung erfassen" at a customer: one transfer, split over the open invoices (AUT-4208). */
export function CustomerTransferDialog({ customer, onClose }: { customer: PayingCustomer | null; onClose: () => void }) {
  const { t } = useTranslation('finance')
  return (
    <Dialog open={customer !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto max-sm:max-w-[calc(100vw-2rem)]">
        <DialogHeader>
          <DialogTitle>{t('receivables.customerPayment.title')}</DialogTitle>
        </DialogHeader>
        {customer ? (
          <>
            <div className="flex items-center gap-1 text-sm text-muted-foreground">
              <span className="min-w-0 break-words">{customer.name}</span>
              <InfoHint label={t('receivables.customerPayment.hintLabel')}>{t('receivables.customerPayment.info')}</InfoHint>
            </div>
            <CustomerTransferBody key={customer.id} customerId={customer.id} onDone={onClose} />
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
