import { useTranslation } from 'react-i18next'
import { formatCurrency, formatNumber } from '@/lib/format'
import { unitCostDeviation } from './unit-cost-deviation'

/** Warns about a likely typo; never blocks the booking. */
export function UnitCostDeviationHint({
  id,
  enteredCost,
  averageCost,
}: {
  id: string
  enteredCost: number | undefined
  averageCost: number | null
}) {
  const { t } = useTranslation('inventory')
  const deviation = unitCostDeviation(enteredCost, averageCost)
  if (!deviation) return null
  const price = formatCurrency(deviation.average)
  return (
    <p id={id} role="status" className="text-xs font-medium text-destructive">
      {deviation.direction === 'higher'
        ? t('dialogs.receiveStock.costMuchHigher', {
            factor: formatNumber(deviation.factor, { maximumFractionDigits: 1 }),
            price,
          })
        : t('dialogs.receiveStock.costMuchLower', { price })}
    </p>
  )
}
