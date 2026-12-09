import type { Access } from '@/access/access'
import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { useVehicleStockPrepOrders } from '@/features/actions/vehicle-stock-prep-orders'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import type {
  createVehicleStockDetailActions,
  VehicleStockDetailActionContext,
} from '@/features/actions/vehicle-stock-actions'

type Props = {
  vehicle: VehicleStockDetail
  detailActions: ReturnType<typeof createVehicleStockDetailActions>
  runContext: VehicleStockDetailActionContext
  access: Access
}

export function StockDetailActions({ vehicle, detailActions, runContext, access }: Props) {
  const { openPrepOrderId } = useVehicleStockPrepOrders(vehicle.id)
  const common = { runContext, access, showIcon: false, className: 'max-sm:min-h-11' } as const
  return (
    <>
      <RegistryActionButton {...common} action={detailActions.listing} record={vehicle} variant="outline" />
      <RegistryActionButton
        {...common}
        action={detailActions.stockPrep}
        record={{ ...vehicle, openPrepOrderId }}
        variant="outline"
        whenUnavailable="disable"
      />
      <RegistryActionButton
        {...common}
        action={detailActions.sell}
        record={vehicle}
        variant="default"
        whenUnavailable="disable"
      />
    </>
  )
}
