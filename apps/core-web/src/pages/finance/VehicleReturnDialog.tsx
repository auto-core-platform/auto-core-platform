import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'

import type { VehicleSaleReversalStatus, VehicleSaleTradeInChoice } from '@/api/vehicle-stock'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { formatCurrency, formatIsoDateOnly } from '@/lib/format'

type TradeIn = NonNullable<VehicleSaleReversalStatus['tradeIn']>

function returnBlockedText(t: TFunction<'finance'>, tradeIn: TradeIn): string | null {
  if (tradeIn.returnBlockedCode === 'VEHICLE_PURCHASE_REVERSAL_BANK_PAID') return bankPaidText(t, tradeIn.bankPayment)
  return codeText(t, tradeIn.returnBlockedCode)
}

function bankPaidText(t: TFunction<'finance'>, payment: TradeIn['bankPayment']): string {
  return t('creditNotes.detail.vehicleReturn.tradeIn.blocked.bankPaid', {
    bank: payment?.bank,
    amount: formatCurrency(Number(payment?.amount)),
    date: formatIsoDateOnly(payment?.paidOn ?? ''),
  })
}

function codeText(t: TFunction<'finance'>, code: TradeIn['returnBlockedCode']): string | null {
  switch (code) {
    case null:
      return null
    case 'VEHICLE_PURCHASE_REVERSAL_IN_PREP':
      return t('creditNotes.detail.vehicleReturn.tradeIn.blocked.inPrep')
    case 'VEHICLE_PURCHASE_REVERSAL_RESERVED':
      return t('creditNotes.detail.vehicleReturn.tradeIn.blocked.reserved')
    case 'FISCAL_PERIOD_LOCKED':
    case 'FISCAL_PERIOD_IN_CLOSING':
      return t('creditNotes.detail.vehicleReturn.tradeIn.blocked.periodLocked')
    case 'VEHICLE_SALE_TRADE_IN_CREDIT_USED':
      return t('creditNotes.detail.vehicleReturn.tradeIn.blocked.creditUsed')
    default:
      return t('creditNotes.detail.vehicleReturn.tradeIn.blocked.sold')
  }
}

type ChoiceProps = {
  value: VehicleSaleTradeInChoice
  checked: boolean
  label: string
  disabled?: boolean
  describedBy?: string
  onSelect: (value: VehicleSaleTradeInChoice) => void
}

function Choice({ value, checked, label, disabled, describedBy, onSelect }: ChoiceProps) {
  return (
    <label className="flex min-h-11 items-center gap-3 rounded-md border px-3 text-sm has-[:disabled]:opacity-60">
      <input
        type="radio"
        name="trade-in-choice"
        value={value}
        checked={checked}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={() => onSelect(value)}
      />
      {label}
    </label>
  )
}

type FormProps = {
  tradeIn: TradeIn
  pending: boolean
  onSubmit: (choice: VehicleSaleTradeInChoice) => void
}

/** Remounts with every opening, so "keep" is preselected again. */
function ReturnForm({ tradeIn, pending, onSubmit }: FormProps) {
  const { t } = useTranslation('finance')
  const [picked, setPicked] = useState<VehicleSaleTradeInChoice>('KEEP')
  const reasonId = useId()
  const reason = returnBlockedText(t, tradeIn)
  // A refreshed status can block the return after it was picked.
  const choice = reason ? 'KEEP' : picked

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!pending) onSubmit(choice)
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm text-muted-foreground">
          {t('creditNotes.detail.vehicleReturn.tradeIn.legend', { vehicle: tradeIn.vehicleLabel })}
        </legend>
        <Choice value="KEEP" checked={choice === 'KEEP'} label={t('creditNotes.detail.vehicleReturn.tradeIn.keep')} onSelect={setPicked} />
        <Choice
          value="RETURN"
          checked={choice === 'RETURN'}
          label={t('creditNotes.detail.vehicleReturn.tradeIn.return')}
          disabled={reason !== null}
          describedBy={disabledReasonDescribedBy(reasonId, reason)}
          onSelect={setPicked}
        />
        <DisabledReason id={reasonId} reason={reason} />
        {choice === 'KEEP' && tradeIn.correctByHand ? (
          <p className="text-sm text-muted-foreground">{t('creditNotes.detail.vehicleReturn.tradeIn.correctByHand')}</p>
        ) : null}
      </fieldset>
      <DialogFooter className="gap-2">
        <DialogClose asChild>
          <Button type="button" variant="outline" className="min-h-11">
            {t('actions.cancel')}
          </Button>
        </DialogClose>
        <Button type="submit" className="min-h-11" disabled={pending}>
          {t('creditNotes.detail.vehicleReturn.confirm')}
        </Button>
      </DialogFooter>
    </form>
  )
}

type Props = FormProps & {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** The take-back of a sale with a trade-in: keep the traded-in car or return it (AUT-4418). */
export function VehicleReturnDialog({ open, onOpenChange, ...form }: Props) {
  const { t } = useTranslation('finance')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <div className="flex items-center justify-center gap-2 sm:justify-start">
            <DialogTitle>{t('creditNotes.detail.vehicleReturn.confirmTitle')}</DialogTitle>
            <InfoHint label={t('creditNotes.detail.vehicleReturn.tradeIn.hintLabel')}>
              {t('creditNotes.detail.vehicleReturn.tradeIn.consequences')}
            </InfoHint>
          </div>
        </DialogHeader>
        <ReturnForm {...form} />
      </DialogContent>
    </Dialog>
  )
}
