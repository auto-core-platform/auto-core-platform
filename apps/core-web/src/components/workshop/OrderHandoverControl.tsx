import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  canHandOverVehicle,
  canRevertVehicleHandover,
  createWorkOrderHandoverActions,
  type WorkOrderHandoverActionContext,
  type WorkOrderHandoverActionRecord,
} from '@/features/actions/work-order-handover-actions'
import { formatDateTime } from '@/lib/format'
import { isInvoiceOpen } from './vehicle-handover-model'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useVehicleHandover, useVehicleHandoverRevert } from './use-vehicle-handover'

/**
 * Header control of a completed or invoiced order: "Fahrzeug übergeben" while the car is still here, then the handover
 * time with "Übergabe zurücknehmen" (AUT-3750).
 * "Rechnung offen" is only a note; it never blocks the handover (AUT-2650).
 */
export function OrderHandoverControl({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const navigate = useNavigate()
  const handover = useVehicleHandover()
  const { mutate } = handover
  const revert = useVehicleHandoverRevert()
  const { mutate: revertHandover } = revert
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
  if (handedOverAt) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-sm font-medium text-foreground" data-testid="order-handed-over">
          {t('handover.done', { when: formatDateTime(String(handedOverAt)) })}
        </p>
        {canRevertVehicleHandover(record) ? (
          <RegistryActionButton
            action={actions[1]}
            record={record}
            runContext={runContext}
            access={access}
            loading={revert.isPending}
            variant="outline"
            className="min-h-11"
          />
        ) : null}
      </div>
    )
  }
  if (!canHandOverVehicle(record)) return null
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="order-handover">
      <RegistryActionButton
        action={actions[0]}
        record={record}
        runContext={runContext}
        access={access}
        loading={handover.isPending}
        variant="outline"
        className="min-h-11"
      />
      {isInvoiceOpen(order.invoice) ? (
        <span className="text-sm text-muted-foreground" data-testid="order-handover-invoice-open">
          {t('handover.invoiceOpen')}
        </span>
      ) : null}
    </div>
  )
}
