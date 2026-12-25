import type { WorkshopCapacityCell } from '@/api/workshop'
import { i18n } from '@/lib/i18n'
import { formatHours, openOrderHours } from '@/features/workshop/capacity/capacity-format'
import { CapacityOrderChip } from './CapacityOrderChip'

type CapacityUnassignedCellProps = {
  cell: WorkshopCapacityCell
  timezone: string
}

/** Orders without a bay for one day: no capacity of their own, only the hours still to place. */
export function CapacityUnassignedCell({ cell, timezone }: CapacityUnassignedCellProps) {
  const openHours = openOrderHours(cell.orders)

  return (
    <div
      className="flex h-full min-h-16 flex-col gap-2 rounded-md border border-dashed border-border bg-muted/30 p-1.5"
    >
      {cell.orders.length > 0 ? (
        <>
          {openHours > 0 ? (
            <p className="text-xs font-medium text-muted-foreground">
              {i18n.t('capacity.cell.unassignedHours', {
                ns: 'workshop',
                hours: formatHours(openHours),
              })}
            </p>
          ) : null}
          <ul className="flex flex-col gap-1.5">
            {cell.orders.map((order) => (
              <li key={order.orderId}>
                <CapacityOrderChip order={order} timezone={timezone} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  )
}
