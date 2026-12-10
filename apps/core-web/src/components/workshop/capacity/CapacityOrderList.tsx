import type { WorkshopCapacityOrder } from '@/api/workshop'
import { CapacityOrderChip } from './CapacityOrderChip'

type CapacityOrderListProps = {
  orders: WorkshopCapacityOrder[]
  timezone: string
}

/** The order chips of one cell; renders nothing for an empty cell. */
export function CapacityOrderList({ orders, timezone }: CapacityOrderListProps) {
  if (orders.length === 0) return null
  return (
    <ul className="flex flex-col gap-1.5">
      {orders.map((order) => (
        <li key={order.orderId}>
          <CapacityOrderChip order={order} timezone={timezone} />
        </li>
      ))}
    </ul>
  )
}
