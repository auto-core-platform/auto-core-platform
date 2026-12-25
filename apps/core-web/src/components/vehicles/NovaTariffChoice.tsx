import { useTranslation } from 'react-i18next'
import type { NovaCalculateResponse } from '@/api/nova'
import { formatCurrency } from '@/lib/utils'

type NovaTariffChoiceProps = {
  rule: NovaCalculateResponse['transitionRule']
  selected: string
  onSelect: (tariffVersionId: string) => void
}

/** Last year's and this year's result side by side when the contract date rule applies. */
export function NovaTariffChoice({ rule, selected, onSelect }: NovaTariffChoiceProps) {
  const { t } = useTranslation('vehicles')
  if (!rule) return null
  return (
    <fieldset>
      <legend className="text-muted-foreground">{t('novaPreview.transitionRule')}</legend>
      {rule.options.map((option, index) => (
        <label key={option.tariffVersionId} className="flex max-sm:min-h-11 pointer-coarse:min-h-11 items-center gap-2">
          <input
            type="radio"
            name="nova-tariff-choice"
            checked={selected === option.tariffVersionId}
            onChange={() => onSelect(option.tariffVersionId)}
          />
          <span>
            {t(index === 0 ? 'novaPreview.transitionRuleProposed' : 'novaPreview.transitionRuleOther', {
              year: option.tariffYear,
              amount: formatCurrency(option.novaAmountEuro),
            })}
          </span>
        </label>
      ))}
    </fieldset>
  )
}
