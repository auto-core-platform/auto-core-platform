import { useTranslation } from 'react-i18next'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { formatHours } from '@/features/workshop/capacity/capacity-format'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import { CapacityOrderChip } from './CapacityOrderChip'

/** AUT-3826: cars still open from this week, listed above the coming week's grid. */
export function CapacityOpenOrders({ week }: { week: WorkshopCapacityWeek }) {
  const { t } = useTranslation('workshop')
  const open = week.openFromThisWeek
  if (!open) return null

  return (
    <section
      aria-labelledby="capacity-open-orders-title"
      className="rounded-xl border border-warning bg-card p-3"
      data-testid="capacity-open-orders"
    >
      <h2 id="capacity-open-orders-title" className="text-sm font-semibold text-foreground">
        {t('capacity.openOrders.title', { count: open.orders.length, hours: formatHours(open.totalHours) })}
      </h2>
      {open.countedOnDate ? (
        <p className="text-xs text-muted-foreground">
          {t('capacity.openOrders.countedOn', { date: formatDateLabel(open.countedOnDate, week.timezone) })}
        </p>
      ) : null}
      <ul className="mt-2 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
        {open.orders.map((order) => (
          <li key={order.orderId}>
            <CapacityOrderChip order={order} timezone={week.timezone} />
          </li>
        ))}
      </ul>
    </section>
  )
}
