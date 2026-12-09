import { useMemo } from 'react'

import type { WorkshopOrder } from '@/api/types'
import { useVehicleStockDetail } from '@/api/vehicle-stock'
import { useWorkshopOrders } from '@/api/workshop'

const PREP_ORDERS_PAGE_SIZE = 50
const OPEN_PREP_STATUSES: ReadonlySet<string> = new Set(['SCHEDULED', 'INTAKE', 'IN_PROGRESS'])

/** Running stock-prep orders of the vehicle, newest first. The orders API is tenant- and site-scoped. */
export function selectOpenPrepOrders(orders: readonly WorkshopOrder[]): WorkshopOrder[] {
  return orders
    .filter((order) => order.purpose === 'STOCK_PREP' && OPEN_PREP_STATUSES.has(order.status))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
}

/** Net cost booked so far: sum of qty x unit price over all task lines. */
export function prepOrderCost(order: Pick<WorkshopOrder, 'tasks'>): number {
  let total = 0
  for (const task of order.tasks ?? []) {
    for (const line of task.lineItems ?? []) {
      total += Number(line.qty) * Number(line.unitPrice)
    }
  }
  return total
}

export function prepOrderAppointment(order: WorkshopOrder): string | null {
  return order.scheduledStartAt ?? order.scheduled_start_at ?? null
}

export function useVehicleStockPrepOrders(vehicleId: string) {
  const filters = useMemo(() => [{ field: 'vehicle_id', value: vehicleId }], [vehicleId])
  const query = useWorkshopOrders(
    { page: 1, pageSize: PREP_ORDERS_PAGE_SIZE, filters },
    { enabled: Boolean(vehicleId) },
  )
  const orders = useMemo(() => selectOpenPrepOrders(query.data?.data ?? []), [query.data?.data])
  return { orders, isLoading: query.isLoading, isError: query.isError, openPrepOrderId: orders[0]?.id ?? null }
}

/** The stock vehicle for the Cmd+K actions: with its running prep order, so "open prep" matches the page button. */
export function useVehicleStockActionRecord(vehicleId: string) {
  const vehicle = useVehicleStockDetail(vehicleId)
  const { openPrepOrderId } = useVehicleStockPrepOrders(vehicleId)
  const record = useMemo(
    () => (vehicle.data ? { ...vehicle.data, openPrepOrderId } : undefined),
    [vehicle.data, openPrepOrderId],
  )
  return { record, isLoading: vehicle.isLoading }
}
