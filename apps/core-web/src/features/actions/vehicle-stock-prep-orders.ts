import { useMemo } from 'react'

import { useMySites } from '@/api/sites'
import type { WorkshopOrder } from '@/api/types'
import { useVehicleStockDetail } from '@/api/vehicle-stock'
import { useWorkshopOrders } from '@/api/workshop'

const PREP_ORDERS_PAGE_SIZE = 50
const OPEN_PREP_STATUSES: ReadonlySet<string> = new Set(['SCHEDULED', 'INTAKE', 'IN_PROGRESS'])

/** Running stock-prep orders of the vehicle, newest first (kept previous data of another vehicle is dropped). The orders API is tenant- and site-scoped. */
export function selectOpenPrepOrders(orders: readonly WorkshopOrder[], vehicleId: string): WorkshopOrder[] {
  return orders
    .filter(
      (order) =>
        order.vehicle_id === vehicleId && order.purpose === 'STOCK_PREP' && OPEN_PREP_STATUSES.has(order.status),
    )
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
}

/** Order value so far (net, selling prices): qty x unit price of all task lines that are not cancelled. */
export function prepOrderValue(order: Pick<WorkshopOrder, 'tasks'>): number {
  let total = 0
  for (const task of order.tasks ?? []) {
    for (const line of task.lineItems ?? []) {
      if (line.partExecutionStatus === 'CANCELLED') continue
      total += Number(line.qty) * Number(line.unitPrice)
    }
  }
  return total
}

export function prepOrderAppointment(order: WorkshopOrder): string | null {
  return order.scheduledStartAt ?? order.scheduled_start_at ?? null
}

/** True when the user can work at a second site, which "Standort wechseln" needs. */
export function useHasOtherSite(): boolean {
  return (useMySites().data?.length ?? 0) > 1
}

export function useVehicleStockPrepOrders(vehicleId: string) {
  const filters = useMemo(() => [{ field: 'vehicle_id', value: vehicleId }], [vehicleId])
  const query = useWorkshopOrders(
    { page: 1, pageSize: PREP_ORDERS_PAGE_SIZE, filters },
    { enabled: Boolean(vehicleId) },
  )
  const orders = useMemo(() => selectOpenPrepOrders(query.data?.data ?? [], vehicleId), [query.data?.data, vehicleId])
  return { orders, isLoading: query.isLoading, isError: query.isError, openPrepOrderId: orders[0]?.id ?? null }
}

/** The stock vehicle for the Cmd+K actions: with its running prep order, so "open prep" matches the page button. */
export function useVehicleStockActionRecord(vehicleId: string) {
  const vehicle = useVehicleStockDetail(vehicleId)
  const prep = useVehicleStockPrepOrders(vehicleId)
  const { openPrepOrderId } = prep
  const hasOtherSite = useHasOtherSite()
  const record = useMemo(
    () => (vehicle.data ? { ...vehicle.data, openPrepOrderId, hasOtherSite } : undefined),
    [vehicle.data, openPrepOrderId, hasOtherSite],
  )
  return { record, isLoading: vehicle.isLoading || prep.isLoading }
}
