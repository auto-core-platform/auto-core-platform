import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  canHandOverVehicle,
  createWorkOrderHandoverActions,
  type WorkOrderHandoverActionContext,
  type WorkOrderHandoverActionRecord,
} from '@/features/actions/work-order-handover-actions'
import { formatDateTime } from '@/lib/format'
import { isInvoiceOpen } from './vehicle-handover-model'
import { useVehicleHandover } from './use-vehicle-handover'

/**
 * Header control of a completed or invoiced order: "Fahrzeug übergeben" while the car is still here, then the handover time.
 * "Rechnung offen" is only a note; it never blocks the handover (AUT-2650).
 */
export function OrderHandoverControl({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const navigate = useNavigate()
  const handover = useVehicleHandover()
  const { mutate } = handover
  const actions = useMemo(() => createWorkOrderHandoverActions(t), [t])
  const record = useMemo<WorkOrderHandoverActionRecord>(
    () => ({ orderId: order.id, orderStatus: order.status, handedOverAt: order.vehicle_handed_over_at }),
    [order.id, order.status, order.vehicle_handed_over_at],
  )
  const runContext = useMemo<WorkOrderHandoverActionContext>(
    () => ({ navigate, page: { handOver: (orderId) => mutate(orderId) } }),
    [navigate, mutate],
  )
  useRegistryActionParam(actions, record, runContext, access)

  const handedOverAt = order.vehicle_handed_over_at
  if (handedOverAt) {
    return (
      <p className="text-sm font-medium text-foreground" data-testid="order-handed-over">
        {t('handover.done', { when: formatDateTime(String(handedOverAt)) })}
      </p>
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
