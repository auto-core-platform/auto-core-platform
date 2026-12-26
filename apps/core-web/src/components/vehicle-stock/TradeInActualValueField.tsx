import { useId, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { NumberField } from '@/components/vehicle-stock/NumberField'

type Props = Omit<ComponentProps<typeof NumberField>, 'kind' | 'id'>

/** AUT-4240: AT only, what the trade-in is actually worth, prefilled with the allowance. */
export function TradeInActualValueField(props: Props) {
  const { t } = useTranslation('vehicleStock')
  const id = useId()
  return (
    <div className="space-y-1 text-sm">
      <div className="flex items-center gap-1.5">
        <label htmlFor={id} className="text-muted-foreground">
          {t('sale.tradeIn.actualValueLabel')}
        </label>
        <InfoHint label={t('sale.tradeIn.actualValueHintAria')}>{t('sale.tradeIn.actualValueHint')}</InfoHint>
      </div>
      <NumberField {...props} id={id} kind="amount" />
    </div>
  )
}
