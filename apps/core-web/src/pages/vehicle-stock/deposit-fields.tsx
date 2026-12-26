import { useTranslation } from 'react-i18next'

import type { DepositMethod, DepositResolution } from '@/api/vehicle-stock'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { formatCurrency } from '@/lib/utils'
import type { DepositDraft } from './stock-reservation'

const METHODS: DepositMethod[] = ['CASH', 'CARD', 'BANK_TRANSFER']
const RESOLUTIONS: DepositResolution[] = ['PAID_BACK', 'CUSTOMER_CREDIT']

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
}: {
  draft: DepositDraft
  onChange: (change: Partial<DepositDraft>) => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <>
      <ChoiceField
        name="reservation-deposit-method"
        legend={t('reservation.method')}
        options={METHODS.map((value) => ({ value, label: t(`reservation.methods.${value}`) }))}
        value={draft.method}
        onChange={(method) => onChange({ method })}
      />
      <div>
        <Label htmlFor="reservation-deposit-received" className="mb-1 text-xs text-muted-foreground">
          {t('reservation.receivedOn')}
        </Label>
        <DateField
          id="reservation-deposit-received"
          value={draft.receivedOn}
          onChange={(receivedOn) => onChange({ receivedOn })}
          aria-label={t('reservation.receivedOn')}
        />
      </div>
      {draft.method === 'CASH' || draft.method === 'CARD' ? (
        <div>
          <Label htmlFor="reservation-deposit-receipt" className="mb-1 text-xs text-muted-foreground">
            {t('reservation.receiptNumber')}
          </Label>
          <Input
            id="reservation-deposit-receipt"
            value={draft.receiptNumber}
            maxLength={100}
            className="h-11 md:h-9"
            onChange={(event) => onChange({ receiptNumber: event.target.value })}
          />
        </div>
      ) : null}
    </>
  )
}

/** What happens with money that leaves the reservation. */
export function DepositResolutionField({
  amount,
  value,
  onChange,
}: {
  amount: string
  value: DepositResolution | null
  onChange: (value: DepositResolution) => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <ChoiceField
      name="reservation-deposit-resolution"
      legend={t('reservation.resolution', { amount: formatCurrency(amount) })}
      options={RESOLUTIONS.map((option) => ({ value: option, label: t(`reservation.resolutions.${option}`) }))}
      value={value}
      onChange={onChange}
    />
  )
}
