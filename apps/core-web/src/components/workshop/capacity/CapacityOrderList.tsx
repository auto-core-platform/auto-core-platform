import type { ReactNode } from 'react'
import type { WorkshopCapacityOrder } from '@/api/workshop'
import { CapacityOrderChip } from './CapacityOrderChip'

type CapacityOrderListProps = {
  orders: WorkshopCapacityOrder[]
  timezone: string
  /** Optional control in the chip's footer (the move menu). */
  renderAction?: (order: WorkshopCapacityOrder) => ReactNode
}

/** The order chips of one cell; renders nothing for an empty cell. */
export function CapacityOrderList({ orders, timezone, renderAction }: CapacityOrderListProps) {
  if (orders.length === 0) return null
  return (
    <ul className="flex flex-col gap-1.5">
      {orders.map((order) => {
        const action = renderAction?.(order)
        return (
          <li key={order.orderId}>
            <CapacityOrderChip order={order} timezone={timezone} action={action} />
          </li>
        )
      })}
    </ul>
  )
}
