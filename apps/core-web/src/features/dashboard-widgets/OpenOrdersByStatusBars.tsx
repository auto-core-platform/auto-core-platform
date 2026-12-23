import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { OPEN_ORDER_WORKFLOW_STATUSES, orderStatusListHref } from '@/features/dashboard-widgets/open-orders-by-status'
import type { DashboardWidgetTableSource } from '@/features/dashboard-widgets/types'
import { formatFieldValue, getValueByPath, stringifyValue } from '@/features/dashboard-widgets/utils'
import { formatNumber } from '@/lib/format'

type OpenOrdersByStatusBarsProps = {
  href: string
  source: DashboardWidgetTableSource
  rows: unknown[]
}

/** One link per open status with its count as text; the bar only repeats the count visually. */
export function OpenOrdersByStatusBars({ href, source, rows }: OpenOrdersByStatusBarsProps) {
  useTranslation('enums') // re-render on language change: status labels are read from the active language
  const statuses = rows.map((row) => stringifyValue(getValueByPath(row, 'status')))
  const bars = OPEN_ORDER_WORKFLOW_STATUSES.map((status) => ({
    status,
    count: statuses.filter((value) => value === status).length,
  }))
  const highest = Math.max(1, ...bars.map((bar) => bar.count))

  return (
    <ul className="space-y-1">
      {bars.map(({ status, count }) => (
        <li key={status}>
          <Link
            to={orderStatusListHref(href, status)}
            className="flex min-h-11 flex-col justify-center gap-1 rounded-sm px-1 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex items-baseline justify-between gap-3 text-sm">
              <span>{formatFieldValue(status, source, 'status')}</span>{' '}
              <span className="font-semibold tabular-nums">{formatNumber(count)}</span>
            </span>
            <span aria-hidden="true" className="block h-2 rounded-full bg-muted">
              <span className="block h-2 rounded-full bg-[var(--chart-1)]" style={{ width: `${(count / highest) * 100}%` }} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
