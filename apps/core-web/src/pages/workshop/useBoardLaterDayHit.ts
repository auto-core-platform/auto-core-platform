import { useQuery } from '@tanstack/react-query'
import { fetchWithAuth } from '@/api/client'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { formatLocalDateInZone, zonedWallClockToUtc } from '@/lib/format/timezone'
import { addLocalDays, parseLocalDate } from '@/features/workshop/planner/planner-time'
import { matchesBoardQuery, normalizeBoardSearchText } from './workshop-board-search'
import { BOARD_TIME_ZONE } from './useBoardDay'

const LOOKUP_DEBOUNCE_MS = 300
const LOOKUP_MIN_LENGTH = 3

type ListedOrder = {
  order_number: string
  scheduled_start_at: string | null
  customer: { first_name: string | null; last_name: string | null; company_name: string | null } | null
  vehicle: { plate: string | null }
}

/** The server search also hits VIN, make or parts: keep only what the board itself would find on that day. */
function foundByBoard(order: ListedOrder, query: string): boolean {
  const customer = order.customer
  return matchesBoardQuery(
    {
      orderNumber: order.order_number,
      vehicle: order.vehicle,
      customer: customer && {
        id: '',
        type: 'PRIVATE',
        firstName: customer.first_name ?? '',
        lastName: customer.last_name ?? '',
        companyName: customer.company_name,
      },
    },
    query,
  )
}

/** Earliest appointment after the board day that matches, as a Vienna date. Null when there is none. */
async function findLaterDay(query: string, boardDate: string): Promise<string | null> {
  const next = parseLocalDate(addLocalDays(boardDate, 1))
  const params = new URLSearchParams({
    search: query,
    statuses: 'SCHEDULED',
    scheduledFrom: zonedWallClockToUtc(BOARD_TIME_ZONE, next.year, next.month, next.day, 0, 0).toISOString(),
    pageSize: '100',
  })
  const response = await fetchWithAuth(`/api/workshop/orders?${params.toString()}`)
  if (!response.ok) throw new Error('Failed to search later appointments')
  const json: { data?: ListedOrder[] } = await response.json()
  const starts = (json.data ?? [])
    .filter((order) => foundByBoard(order, query))
    .flatMap((order) => (order.scheduled_start_at ? [order.scheduled_start_at] : []))
    .sort()
  return starts.length > 0 ? formatLocalDateInZone(new Date(starts[0]), BOARD_TIME_ZONE) : null
}

/** Tenant and site scoped by the order list API. Off while `enabled` is false or the query is very short. */
export function useBoardLaterDayHit(query: string, boardDate: string, enabled: boolean): string | null {
  const debounced = useDebouncedValue(query.trim(), LOOKUP_DEBOUNCE_MS)
  const hit = useQuery({
    queryKey: ['workshop', 'board-later-day', boardDate, debounced],
    queryFn: () => findLaterDay(debounced, boardDate),
    enabled: enabled && normalizeBoardSearchText(debounced).length >= LOOKUP_MIN_LENGTH,
  })
  // While the debounce lags behind the input, the previous answer belongs to another query.
  return enabled && debounced === query.trim() ? (hit.data ?? null) : null
}
