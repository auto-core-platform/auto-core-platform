import { useId, type FocusEventHandler } from 'react'
import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { TRANSFER_REFERENCE_MAX_LENGTH } from './transfer-payment-form'

type FieldProps = { value: string; onChange: (value: string) => void }

/** Required amount of a bank transfer, typed with a decimal comma. */
export function TransferAmountField({ value, onChange, onFocus }: FieldProps & { onFocus?: FocusEventHandler<HTMLInputElement> }) {
  const { t } = useTranslation('finance')
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>{t('settlement.transfer.amount')}</Label>
      <Input
        id={id}
        className="min-h-11"
        inputMode="decimal"
        aria-required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={onFocus}
      />
    </div>
  )
}

/** Required short reference of a bank transfer, with the hint on what not to type. */
export function TransferReferenceField({ value, onChange }: FieldProps) {
  const { t } = useTranslation('finance')
  const id = useId()
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>{t('settlement.transfer.reference')}</Label>
        <InfoHint label={t('settlement.transfer.hintLabel')}>{t('settlement.transfer.referenceHint')}</InfoHint>
      </div>
      <Input
        id={id}
        className="min-h-11"
        maxLength={TRANSFER_REFERENCE_MAX_LENGTH}
        aria-required
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}
