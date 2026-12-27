import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'

import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { PageHeader } from '@/components/layout/PageHeader'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { executeEntityAction } from '@/features/actions/entity-action'
import type {
  createVehicleStockDetailActions,
  VehicleStockDetailActionContext,
} from '@/features/actions/vehicle-stock-actions'

export type StockDetailHeaderProps = {
  vehicle: VehicleStockDetail
  back: ReturnType<typeof createVehicleStockDetailActions>['back']
  runContext: VehicleStockDetailActionContext
}

export function StockDetailHeader({
  vehicle,
  back,
  runContext,
  status,
  actions,
}: StockDetailHeaderProps & { status: string | null; actions?: ReactNode }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <PageHeader
      className="mb-0"
      leading={
        <Button
          variant="ghost"
          size="icon"
          className="max-sm:min-h-11 max-sm:min-w-11"
          aria-label={t('stockDetail.backAria')}
          data-action-id={back.id}
          onClick={() => executeEntityAction(back, vehicle, runContext)}
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
      }
      title={`${vehicle.year} ${vehicle.make} ${vehicle.model}`}
      description={
        <span className="flex flex-wrap items-center gap-2">
          {/* text-base keeps the VIN at its former size; PageHeader descriptions default to text-sm. */}
          <span className="text-base">{vehicle.vin || t('stockDetail.noVin')}</span>
          {status ? <StatusBadge status={status} /> : null}
        </span>
      }
      actions={actions}
    />
  )
}
