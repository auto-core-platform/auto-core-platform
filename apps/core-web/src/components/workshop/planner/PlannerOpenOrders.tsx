import { useMemo } from 'react'
import { useWorkshopOrders } from '@/api/workshop'
import { OpenOrderNotice } from '@/components/workshop/BookingRequestOpenOrder'
import { scheduledStartOf } from '@/features/workshop/scheduled-order-choice'

const OPEN_ORDERS_PAGE_SIZE = 5

/**
 * AUT-3776: the chosen vehicle's live orders with their date and link, so the advisor sees them before picking a day.
 * The list without a status filter returns live orders only, scoped to tenant and site by the API.
 */
export function PlannerOpenOrders({ vehicleId }: { vehicleId: string }) {
  const filters = useMemo(() => [{ field: 'vehicle_id', value: vehicleId }], [vehicleId])
  const { data } = useWorkshopOrders({ page: 1, pageSize: OPEN_ORDERS_PAGE_SIZE, filters })
  // keepPreviousData can still hold the previous vehicle's list right after a switch.
  const orders = (data?.data ?? []).filter((order) => order.vehicle_id === vehicleId)
  if (orders.length === 0) return null
  return (
    <div className="flex flex-col items-start gap-1" data-testid="planner-open-orders">
      {orders.map((order) => (
        <OpenOrderNotice
          key={order.id}
          order={{ id: order.id, orderNumber: order.order_number, scheduledStartAt: scheduledStartOf(order) }}
        />
      ))}
    </div>
  )
}
