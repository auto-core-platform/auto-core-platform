import { useTranslation } from 'react-i18next'

import type { DepositMethod, DepositResolution, PayBackMethod } from '@/api/vehicle-stock'
import { useBookingLock } from '@/api/usePostingLock'
import { BookingDateField } from '@/features/posting-date/BookingDateField'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { formatCurrency } from '@/lib/utils'
import type { DepositAnswer, DepositDraft } from './stock-reservation'

const METHODS: DepositMethod[] = ['CASH', 'CARD', 'BANK_TRANSFER']
const RESOLUTIONS: DepositResolution[] = ['PAID_BACK', 'CUSTOMER_CREDIT']
const PAY_BACK_METHODS: PayBackMethod[] = ['BANK_TRANSFER', 'CASH']

/** With ACP as the register only the transfer is new money; a stored cash or card deposit keeps its own type. */
function offeredMethods(acpRegister: boolean, stored: DepositMethod | null): DepositMethod[] {
  if (!acpRegister) return METHODS
  return METHODS.filter((method) => method === 'BANK_TRANSFER' || method === stored)
}

export function ChoiceField<T extends string>({
  name,
  legend,
  options,
  value,
  onChange,
}: {
  name: string
  legend: string
  options: Array<{ value: T; label: string }>
  value: T | '' | null
  onChange: (value: T) => void
}) {
  return (
    <fieldset aria-required="true">
      <legend className={`mb-1 text-xs text-muted-foreground ${REQUIRED_LABEL_CLASS}`}>{legend}</legend>
      <div className="flex flex-wrap gap-x-4">
        {options.map((option) => (
          <label key={option.value} className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="radio"
              name={name}
              className="h-4 w-4 accent-primary"
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** How the deposit came in: payment type, day and, for cash and card, the receipt of the register. */
export function DepositReceivedFields({
  draft,
  onChange,
  acpRegister,
  storedMethod,
  receiptRequired,
}: {
  draft: DepositDraft
  onChange: (change: Partial<DepositDraft>) => void
  acpRegister: boolean
  /** Method of the deposit this reservation already holds; "" for one taken before it was recorded. */
  storedMethod: DepositMethod | '' | null
  receiptRequired: boolean
}) {
  const { t } = useTranslation('vehicleStock')
  // A deposit that is already booked keeps its day, also when that month was closed since.
  const lock = useBookingLock({}, storedMethod === null)
  // An old deposit without a payment type may still be completed with any of the three.
  const methods = offeredMethods(acpRegister && storedMethod !== '', storedMethod || null)
  return (
    <>
      <ChoiceField
        name="reservation-deposit-method"
        legend={t('reservation.method')}
        options={methods.map((value) => ({ value, label: t(`reservation.methods.${value}`) }))}
        value={draft.method}
        onChange={(method) => onChange({ method })}
      />
      {acpRegister ? <p className="text-xs text-muted-foreground">{t('reservation.bankOnly')}</p> : null}
      <div>
        <Label htmlFor="reservation-deposit-received" className="mb-1 text-xs text-muted-foreground">
          {t('reservation.receivedOn')}
        </Label>
        <BookingDateField
          lock={lock}
          id="reservation-deposit-received"
          value={draft.receivedOn}
          onChange={(receivedOn) => onChange({ receivedOn })}
          aria-label={t('reservation.receivedOn')}
        />
      </div>
      {draft.method === 'CASH' || draft.method === 'CARD' ? (
        <div>
          <Label
            htmlFor="reservation-deposit-receipt"
            className={`mb-1 text-xs text-muted-foreground ${receiptRequired ? REQUIRED_LABEL_CLASS : ''}`}
          >
            {t('reservation.receiptNumber')}
          </Label>
          <Input
            id="reservation-deposit-receipt"
            value={draft.receiptNumber}
            maxLength={100}
            aria-required={receiptRequired}
            className="h-11 md:h-9"
            onChange={(event) => onChange({ receiptNumber: event.target.value })}
          />
        </div>
      ) : null}
    </>
  )
}

/** What happens with money that leaves the reservation and, when it is paid back, how. */
export function DepositResolutionField({
  amount,
  value,
  onChange,
}: {
  amount: string
  value: DepositAnswer
  onChange: (value: DepositAnswer) => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <>
      <ChoiceField
        name="reservation-deposit-resolution"
        legend={t('reservation.resolution', { amount: formatCurrency(amount) })}
        options={RESOLUTIONS.map((option) => ({ value: option, label: t(`reservation.resolutions.${option}`) }))}
        value={value.resolution}
        onChange={(resolution) => onChange({ ...value, resolution })}
      />
      {value.resolution === 'PAID_BACK' ? (
        <ChoiceField
          name="reservation-deposit-payback-method"
          legend={t('reservation.payBackMethod')}
          options={PAY_BACK_METHODS.map((option) => ({ value: option, label: t(`reservation.payBackMethods.${option}`) }))}
          value={value.method}
          onChange={(method) => onChange({ ...value, method })}
        />
      ) : null}
    </>
  )
}
