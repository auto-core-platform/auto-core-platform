import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { VehicleStockAgeReportResponse } from '@/api/vehicle-stock'

/** Next to the stock value: how many cars count with 0 because no cost is recorded; a click lists them (AUT-3620). */
export function MissingCostHint({ totals, active, onToggle }: {
  totals: VehicleStockAgeReportResponse['summary']['totals'] | undefined
  active: boolean
  onToggle: (missingCost: 'true' | 'ALL') => void
}) {
  const { t } = useTranslation('vehicleStock')
  const missing = totals?.missing_cost_count ?? 0
  // While the filter is on, the way back stays even if no such car is left.
  if (!active && missing === 0) return null
  return (
    <Button
      type="button"
      variant="link"
      className="h-auto min-h-11 whitespace-normal p-0 text-left text-warning"
      aria-pressed={active}
      data-action-exempt="ui-state"
      onClick={() => onToggle(active ? 'ALL' : 'true')}
    >
      {active ? t('reports.ageTotals.missingCostClear') : t('reports.ageTotals.missingCost', { missing, count: totals?.count ?? 0 })}
    </Button>
  )
}
