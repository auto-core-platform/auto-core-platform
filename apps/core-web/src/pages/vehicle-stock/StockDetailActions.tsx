import type { Access } from '@/access/access'
import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { useHasOtherSite, useVehicleStockPrepOrders } from '@/features/actions/vehicle-stock-prep-orders'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  isVehicleStockSellable,
  type createVehicleStockDetailActions,
  type VehicleStockDetailActionContext,
} from '@/features/actions/vehicle-stock-actions'

type Props = {
  vehicle: VehicleStockDetail
  detailActions: ReturnType<typeof createVehicleStockDetailActions>
  runContext: VehicleStockDetailActionContext
  access: Access
}

const REASON_ID = 'stock-detail-unavailable-reason'

/** Visible on touch too: why the prep and sell buttons are disabled. */
export function StockUnavailableHint({ vehicle, detailActions }: Pick<Props, 'vehicle' | 'detailActions'>) {
  const { sell } = detailActions
  // Not `sell.isEnabled`: a car with an open draft can be "sold" (opened) while stock prep stays disabled.
  if (isVehicleStockSellable(vehicle)) return null
  return (
    <p id={REASON_ID} className="text-sm text-muted-foreground">
      {sell.unavailableReason?.(vehicle)}
    </p>
  )
}

export function StockDetailActions({ vehicle, detailActions, runContext, access }: Props) {
  const { openPrepOrderId } = useVehicleStockPrepOrders(vehicle.id)
  const prepRecord = { ...vehicle, openPrepOrderId }
  const moveRecord = { ...vehicle, hasOtherSite: useHasOtherSite() }
  const common = { runContext, access, showIcon: false, className: 'max-sm:min-h-11' } as const
  return (
    <>
      <RegistryActionButton {...common} action={detailActions.listing} record={vehicle} variant="outline" />
      <RegistryActionButton {...common} action={detailActions.moveSite} record={moveRecord} variant="outline" />
      <RegistryActionButton
        {...common}
        action={detailActions.stockPrep}
        record={prepRecord}
        variant="outline"
        whenUnavailable="disable"
        aria-describedby={detailActions.stockPrep.isEnabled(prepRecord) ? undefined : REASON_ID}
      />
      <RegistryActionButton
        {...common}
        action={detailActions.testDrive}
        record={vehicle}
        variant="outline"
        whenUnavailable="disable"
        aria-describedby={detailActions.testDrive.isEnabled(vehicle) ? undefined : REASON_ID}
      />
      <RegistryActionButton
        {...common}
        action={detailActions.sell}
        record={vehicle}
        variant="default"
        whenUnavailable="disable"
        aria-describedby={detailActions.sell.isEnabled(vehicle) ? undefined : REASON_ID}
      />
    </>
  )
}
