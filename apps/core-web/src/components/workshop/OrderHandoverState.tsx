import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWorkOrderHandoverActions,
  type WorkOrderHandoverActionContext,
  type WorkOrderHandoverActionRecord,
} from '@/features/actions/work-order-handover-actions'
import { formatDateTime } from '@/lib/format'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useVehicleHandover, useVehicleHandoverRevert } from './use-vehicle-handover'

/**
 * When the car was handed over, and the runner of "Fahrzeug übergeben" and "Übergabe zurücknehmen" (AUT-2650, AUT-3750),
 * which stand in the "⋯" of the order and in Cmd+K.
 */
export function OrderHandoverState({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const navigate = useNavigate()
  const { mutate } = useVehicleHandover()
  const { mutate: revertHandover } = useVehicleHandoverRevert()
  const vehicleLabel = order.vehicle.plate || formatVehicleLabel(order.vehicle)
  const actions = useMemo(() => createWorkOrderHandoverActions(t), [t])
  const record = useMemo<WorkOrderHandoverActionRecord>(
    () => ({ orderId: order.id, orderStatus: order.status, handedOverAt: order.vehicle_handed_over_at }),
    [order.id, order.status, order.vehicle_handed_over_at],
  )
  const runContext = useMemo<WorkOrderHandoverActionContext>(
    () => ({
      navigate,
      page: { handOver: (orderId) => mutate({ orderId, orderStatus: order.status, vehicleLabel }), revertHandover },
    }),
    [navigate, mutate, order.status, revertHandover, vehicleLabel],
  )
  useRegistryActionParam(actions, record, runContext, access)

  const handedOverAt = order.vehicle_handed_over_at
  if (!handedOverAt) return null
  return (
    <p className="flex items-center justify-between gap-3 border bg-card text-xs text-muted-foreground" data-testid="order-handed-over">
      {t('handover.doneLabel')}
      <span className="tabular-nums text-foreground">{formatDateTime(String(handedOverAt))}</span>
    </p>
  )
}
