import type { DataTableQueryParams, FilterParam } from '@/hooks/useDataTableQuery'
import { resolveRelativeDay } from '@/lib/relative-day'

/** Filters the order list API applies itself; `scheduled_*` and `pickup_*` accept `today` / `tomorrow` (dashboard links stay current). */
export const WORKSHOP_ORDER_EXACT_FILTER_MAP = {
  customer_id: 'customerId',
  vehicle_id: 'vehicleId',
  statuses: 'statuses',
  estimate_state: 'estimateStates',
  scheduled_from: 'scheduledFrom',
  scheduled_before: 'scheduledBefore',
  waiting_tasks: 'waitingTasks',
  pickup_from: 'pickupFrom',
  pickup_before: 'pickupBefore',
  pickup_ready: 'readyForPickup',
  match_exact_number: 'matchExactNumber',
}

/** The query with `today` / `tomorrow` in the schedule and pickup filters replaced by the instant of that Vienna midnight. */
export function resolveWorkshopOrderDays(queryParams: DataTableQueryParams, today?: string): DataTableQueryParams {
  return {
    ...queryParams,
    filters: queryParams.filters.map((filter) =>
      /^(scheduled|pickup)_/.test(filter.field) ? { ...filter, value: resolveRelativeDay(filter.value, today) } : filter,
    ),
  }
}

export const WORKSHOP_ORDER_QUICK_FILTERS = ['open', 'today', 'waiting', 'pickup', 'ready', 'all'] as const
export type WorkshopOrderQuickFilter = (typeof WORKSHOP_ORDER_QUICK_FILTERS)[number]

/** The list shows open orders unless the URL says otherwise (`filter_status`). */
export const DEFAULT_WORKSHOP_ORDER_QUICK_FILTER: WorkshopOrderQuickFilter = 'open'

const OPEN_STATUSES = 'SCHEDULED,INTAKE,IN_PROGRESS'

export function parseWorkshopOrderQuickFilter(value: string | undefined): WorkshopOrderQuickFilter {
  return WORKSHOP_ORDER_QUICK_FILTERS.find((key) => key === value) ?? DEFAULT_WORKSHOP_ORDER_QUICK_FILTER
}

function quickFilterApiFilters(quick: WorkshopOrderQuickFilter): FilterParam[] {
  switch (quick) {
    case 'open':
      return [{ field: 'statuses', value: OPEN_STATUSES }]
    case 'today':
      return [
        { field: 'statuses', value: OPEN_STATUSES },
        { field: 'scheduled_from', value: 'today' },
        { field: 'scheduled_before', value: 'tomorrow' },
      ]
    case 'waiting':
      return [
        { field: 'statuses', value: OPEN_STATUSES },
        { field: 'waiting_tasks', value: 'true' },
      ]
    case 'pickup':
      // The API rule shared with the board: finished or invoiced, car not handed over (AUT-2849).
      return [{ field: 'pickup_ready', value: 'true' }]
    case 'ready':
      return [{ field: 'statuses', value: 'COMPLETED' }]
    case 'all':
      return []
  }
}

const WORKSHOP_ORDER_STATUSES = ['SCHEDULED', 'INTAKE', 'IN_PROGRESS', 'COMPLETED', 'INVOICED', 'CANCELLED']

/** Filters that decide which order statuses or days the list shows: a quick filter replaces them, they replace the default. */
export const WORKSHOP_ORDER_STATUS_SCOPE_FIELDS = ['statuses', 'scheduled_from', 'scheduled_before', 'pickup_from', 'pickup_before', 'waiting_tasks', 'pickup_ready']

function hasStatusScope(filters: FilterParam[]): boolean {
  return filters.some((filter) => WORKSHOP_ORDER_STATUS_SCOPE_FIELDS.includes(filter.field))
}

/** An order status in `filter_status` (dashboard donut drill-down) means exactly that status, not a quick filter. */
function orderStatusValue(filters: FilterParam[]): string | undefined {
  const value = filters.find((filter) => filter.field === 'status')?.value
  return value !== undefined && WORKSHOP_ORDER_STATUSES.includes(value) ? value : undefined
}

/** The quick filter to show as pressed; none while explicit status filters or a single order status are in the URL. */
export function activeWorkshopOrderQuickFilter(filters: FilterParam[]): WorkshopOrderQuickFilter | undefined {
  if (hasStatusScope(filters) || orderStatusValue(filters)) return undefined
  return parseWorkshopOrderQuickFilter(filters.find((filter) => filter.field === 'status')?.value)
}

/**
 * Turns the `status` quick filter of the URL into the API filters. Explicit API filters (dashboard links with
 * `filter_statuses`, an order status from the donut) win: the default "open" never narrows them.
 */
export function resolveWorkshopOrderQuickFilter(queryParams: DataTableQueryParams): DataTableQueryParams {
  const rest = queryParams.filters.filter((filter) => filter.field !== 'status')
  const orderStatus = orderStatusValue(queryParams.filters)
  if (hasStatusScope(rest)) return { ...queryParams, filters: rest }
  const added = orderStatus
    ? [{ field: 'statuses', value: orderStatus }]
    : quickFilterApiFilters(parseWorkshopOrderQuickFilter(queryParams.filters.find((filter) => filter.field === 'status')?.value))
  return { ...queryParams, filters: [...rest, ...added] }
}

/** AUT-4021: the query of the "all" view with the same search and remaining filters. */
export function allViewWorkshopOrderQuery(queryParams: DataTableQueryParams): DataTableQueryParams {
  const scope = ['status', ...WORKSHOP_ORDER_STATUS_SCOPE_FIELDS]
  return { ...queryParams, filters: queryParams.filters.filter((filter) => !scope.includes(filter.field)) }
}
