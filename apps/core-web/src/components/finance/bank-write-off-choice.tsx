import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { formatCurrency } from '@/lib/format'
import type { BankWriteOffChoice } from '@/pages/finance/useBankWriteOffChoice'
import type { WriteOffReason } from './bank-write-off'

const LABEL_KEYS = {
  OPEN: 'bankReconciliation.writeOff.keepOpen',
  SKONTO: 'bankReconciliation.writeOff.skonto',
  SMALL_AMOUNT: 'bankReconciliation.writeOff.smallAmount',
} as const

function ChoiceRadio({
  value,
  checked,
  disabled,
  onSelect,
}: {
  value: WriteOffReason | null
  checked: boolean
  disabled: boolean
  onSelect: (value: WriteOffReason | null) => void
}) {
  const { t } = useTranslation('finance')
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-foreground">
      <input
        type="radio"
        name="bank-write-off"
        className="h-4 w-4"
        checked={checked}
        disabled={disabled}
        onChange={() => onSelect(value)}
      />
      {t(LABEL_KEYS[value ?? 'OPEN'])}
    </label>
  )
}

/** What happens to the small rest, decided in the same step as the confirmation (AUT-2915). */
export function BankWriteOffChoiceSection({ writeOff, disabled }: { writeOff: BankWriteOffChoice; disabled: boolean }) {
  const { t } = useTranslation('finance')
  const { offer, reason, select } = writeOff
  if (!offer) return null
  const heading = t('bankReconciliation.writeOff.heading', {
    amount: formatCurrency(Number(offer.rest)),
    number: offer.invoiceNumber,
  })
  return (
    <div className="space-y-1" data-testid="bank-write-off">
      <div className="flex items-center gap-1">
        <h2 id="bank-write-off-heading" className="text-sm font-semibold text-foreground">
          {heading}
        </h2>
        <InfoHint label={t('bankReconciliation.writeOff.hintLabel')}>{t('bankReconciliation.writeOff.choiceHint')}</InfoHint>
      </div>
      <div role="radiogroup" aria-labelledby="bank-write-off-heading" className="flex flex-wrap gap-x-6">
        {[null, ...offer.reasons].map((value) => (
          <ChoiceRadio
            key={value ?? 'OPEN'}
            value={value}
            checked={reason === value}
            disabled={disabled}
            onSelect={select}
          />
        ))}
      </div>
    </div>
  )
}
