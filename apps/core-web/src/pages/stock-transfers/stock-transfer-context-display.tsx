import { Link } from 'react-router-dom'
import type { StockTransfer } from '@/api/stock-transfers'
import { formatDate } from '@/lib/format'

/** Needed-by is a calendar day (YYYY-MM-DD): format it as UTC so the day never shifts. */
export function formatNeededBy(neededBy: string | null | undefined): string {
  return neededBy ? formatDate(neededBy, { timeZone: 'UTC' }) : ''
}

/** Workshop order of the request as a link; empty until the order number is known (never the internal id). */
export function WorkshopOrderLink({ transfer }: { transfer: Pick<StockTransfer, 'workshopOrderId' | 'workshopOrderNumber'> }) {
  if (!transfer.workshopOrderId || !transfer.workshopOrderNumber) return null
  return (
    <Link
      to={`/workshop/orders/${transfer.workshopOrderId}`}
      className="whitespace-nowrap font-medium hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
    >
      {transfer.workshopOrderNumber}
    </Link>
  )
}
