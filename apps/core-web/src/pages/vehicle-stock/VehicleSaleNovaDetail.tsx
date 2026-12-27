import { useTranslation } from 'react-i18next'

import type { VehicleSaleLine } from '@/api/vehicle-stock'
import { formatNumber } from '@/lib/format/display'
import { formatCurrency } from '@/lib/utils'
import { VehicleSaleNovaWarnings } from './VehicleSaleNovaWarnings'

/** Below the NoVA position: how the amount was made, and whether it still fits the sale. */
export function VehicleSaleNovaDetail({ nova }: { nova: VehicleSaleLine['nova'] }) {
  const { t } = useTranslation('vehicleStock')
  if (!nova) return null
  const explanation =
    nova.source === 'MANUAL'
      ? t('sale.nova.sourceDetail', { source: nova.source_text ?? '' })
      : t('sale.nova.calculatedDetail', {
          rate: formatNumber(nova.rate ?? 0),
          co2: formatNumber(nova.co2 ?? 0),
          malus: formatCurrency(nova.malus ?? 0),
          deduction: formatCurrency(nova.deduction ?? 0),
        })
  return (
    <>
      <div className="text-xs text-muted-foreground">{explanation}</div>
      <VehicleSaleNovaWarnings warnings={nova.warnings} />
      {nova.state === 'CHECK' ? (
        <p role="status" className="text-xs font-medium text-warning">
          {t('sale.nova.check')}
        </p>
      ) : null}
    </>
  )
}
