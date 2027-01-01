import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useMemo } from 'react'

import type { WorkshopOrder } from '@/api/types'
import type { DataTableExportAll } from '@/components/data-table/data-table-props'
import type { WorkshopOrderListRow } from '@/features/actions/work-order-row-actions'
import { workshopWaitingStates } from './workshop-order-waiting'
import { getWorkshopCustomerDisplayName } from '@/features/workshop/pick-utils'
import { useRetainedQueryData } from '@/hooks/useRetainedQueryData'
import { formatDate } from '@/lib/format'
import { workshopOrderNetTotal, workshopOrderScheduledEnd, workshopOrderScheduledStart } from './workshop-order-list-fields'

function safetyDefectCount(order: Pick<WorkshopOrder, 'openSafetyDefects'>): number {
  return order.openSafetyDefects?.length ?? 0
}

function toWorkshopOrderListRow(order: WorkshopOrder): WorkshopOrderListRow {
  return {
    id: order.id,
    orderNo: order.order_number ?? order.id,
    customer: getWorkshopCustomerDisplayName(order),
    vehicle: `${formatVehicleLabel(order.vehicle)}`,
    plate: order.vehicle?.plate ?? null,
    keyTag: order.key_tag ?? null,
    openedAt: formatDate(order.createdAt),
    total: workshopOrderNetTotal(order),
    mechanicId: order.mechanicId ?? order.mechanic_id ?? null,
    serviceAdvisorId: order.service_advisor_id ?? null,
    serviceAdvisorName: order.service_advisor_name ?? null,
    serviceAdvisorActive: order.service_advisor_active ?? null,
    scheduledStartAt: workshopOrderScheduledStart(order),
    scheduledEndAt: workshopOrderScheduledEnd(order),
    status: order.status,
    estimateState: order.estimateState ?? null,
    safetyDefectCount: safetyDefectCount(order),
    waitingStates: workshopWaitingStates(order),
    pickupPromisedAt: order.pickup_promised_at ? String(order.pickup_promised_at) : null,
    blocker: order.blocker ?? null,
    warrantyApprovalExpired: order.warrantyApprovalExpired,
  }
}

/** The all-pages fetch of the list, answering table rows like the rendered page (AUT-4023). */
export function toWorkshopOrderRowExport(
  exportAllOrders: DataTableExportAll<WorkshopOrder> | undefined,
): DataTableExportAll<WorkshopOrderListRow> | undefined {
  if (!exportAllOrders) return undefined
  return async (cap) => {
    const { rows, capped } = await exportAllOrders(cap)
    return { rows: rows.map(toWorkshopOrderListRow), capped }
  }
}

/** `orders` are the server rows of the active list mode (offset page or loaded infinite blocks). */
export function useWorkshopOrderListRows(
  orders: WorkshopOrder[] | undefined,
  isError: boolean,
) {
  const retained = useRetainedQueryData(orders)
  const visibleOrders = retained.data
  const loadedRows = useMemo<WorkshopOrderListRow[]>(() => {
    const source = visibleOrders ?? []
    return source.map(toWorkshopOrderListRow)
  }, [visibleOrders])
  return {
    loadedRows,
    showingStaleError: isError && retained.isRetained,
  }
}
