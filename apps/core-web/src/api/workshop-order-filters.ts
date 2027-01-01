import type { DataTableQueryParams, FilterParam } from '@/hooks/useDataTableQuery'
import { resolveRelativeDay } from '@/lib/relative-day'

/** Filters the order list API applies itself; `scheduled_*` and `pickup_*` accept `today` / `tomorrow` (dashboard links stay current). */
export const WORKSHOP_ORDER_EXACT_FILTER_MAP = {
  customer_id: 'customerId',
  vehicle_id: 'vehicleId',
  statuses: 'statuses',
  estimate_state: 'estimateStates',
  mechanicId: 'mechanicIds',
  serviceAdvisorId: 'serviceAdvisorIds',
  scheduled_from: 'scheduledFrom',
  scheduled_before: 'scheduledBefore',
  workshop_day: 'workshopDay',
  waiting_tasks: 'waitingTasks',
  include_due: 'includeDue',
  pickup_from: 'pickupFrom',
  pickup_before: 'pickupBefore',
  pickup_ready: 'readyForPickup',
  match_exact_number: 'matchExactNumber',
}

/** `filter_mechanicId` value for orders without a mechanic (AUT-4025). */
export const NO_MECHANIC_FILTER_VALUE = 'none'

/** AUT-4906: values of the service advisor filter (list and planner) next to an employee id. */
export const MY_ORDERS_ADVISOR_FILTER_VALUE = 'me'
export const NO_ADVISOR_FILTER_VALUE = 'none'

/** Nothing but "my orders" narrows this view: then a missing employee link may be why it is empty. */
export function isOnlyMyOrdersFilter(queryParams: DataTableQueryParams): boolean {
  const { search, filters } = allViewWorkshopOrderQuery(queryParams)
  return (
    !search?.trim() && filters.length === 1 && filters[0].field === 'serviceAdvisorId' && filters[0].value === MY_ORDERS_ADVISOR_FILTER_VALUE
  )
}

/**
 * The query with `today` / `tomorrow` in the schedule and pickup filters replaced by the instant of that Vienna
 * midnight. `workshop_day=today` stays: only the API knows the date in the time zone of the site (AUT-2872).
 */
export function resolveWorkshopOrderDays(queryParams: DataTableQueryParams, today?: string): DataTableQueryParams {
  return {
    ...queryParams,
    filters: queryParams.filters.map((filter) =>
      /^(scheduled|pickup)_/.test(filter.field) ? { ...filter, value: resolveRelativeDay(filter.value, today) } : filter),
  }
}

export const WORKSHOP_ORDER_QUICK_FILTERS = ['open', 'today', 'waiting', 'pickup', 'ready', 'cancelled', 'all'] as const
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
        { field: 'workshop_day', value: 'today' },
        // AUT-4022: with everything still owed from before today, and the pickups promised for today.
        { field: 'include_due', value: 'true' },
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
    case 'cancelled':
      return [{ field: 'statuses', value: 'CANCELLED' }]
    case 'all':
      return []
  }
}

const WORKSHOP_ORDER_STATUSES = ['SCHEDULED', 'INTAKE', 'IN_PROGRESS', 'COMPLETED', 'INVOICED', 'CANCELLED']

/** Filters that decide which order statuses or days the list shows: a quick filter replaces them, they replace the default. */
export const WORKSHOP_ORDER_STATUS_SCOPE_FIELDS = ['statuses', 'scheduled_from', 'scheduled_before', 'workshop_day', 'include_due', 'pickup_from', 'pickup_before', 'waiting_tasks', 'pickup_ready']

function hasStatusScope(filters: FilterParam[]): boolean {
  return filters.some((filter) => WORKSHOP_ORDER_STATUS_SCOPE_FIELDS.includes(filter.field))
}

/** An order status in `filter_status` (dashboard donut drill-down) means exactly that status, not a quick filter. */
function orderStatusValue(filters: FilterParam[]): string | undefined {
  const value = filters.find((filter) => filter.field === 'status')?.value
  return value !== undefined && WORKSHOP_ORDER_STATUSES.includes(value) ? value : undefined
}

/** Which statuses and days a filter set shows, independent of the order of filters and of listed statuses. */
function statusScopeSignature(filters: FilterParam[]): string {
  return filters
    .filter((filter) => WORKSHOP_ORDER_STATUS_SCOPE_FIELDS.includes(filter.field))
    .map((filter) => `${filter.field}=${filter.value.split(',').sort().join(',')}`)
    .sort()
    .join('&')
}

/**
 * The quick filter to show as pressed: the one that asks the API for the same orders as the URL (AUT-2869), so a
 * dashboard link with `filter_statuses=COMPLETED` presses "ready" too. None when no quick filter shows that list.
 */
export function activeWorkshopOrderQuickFilter(filters: FilterParam[]): WorkshopOrderQuickFilter | undefined {
  const shown = statusScopeSignature(resolveWorkshopOrderQuickFilter({ page: 1, pageSize: 1, filters }).filters)
  return WORKSHOP_ORDER_QUICK_FILTERS.find((key) => statusScopeSignature(quickFilterApiFilters(key)) === shown)
}

/** The URL filters no pressed quick filter stands for: the list shows each as a removable mark (AUT-2869). */
export function unpressedWorkshopOrderFilters(filters: FilterParam[]): FilterParam[] {
  const pressed = activeWorkshopOrderQuickFilter(filters) !== undefined
  const scoped = hasStatusScope(filters)
  return filters.filter((filter) => {
    // Next to explicit status filters the API ignores `status`, so it narrows nothing.
    if (filter.field === 'status') return !pressed && !scoped
    return !(pressed && WORKSHOP_ORDER_STATUS_SCOPE_FIELDS.includes(filter.field))
  })
}

/** The "today" link from before the workshop day: its filters name appointments only. */
const DUE_TODAY_LINK_FILTERS: FilterParam[] = [
  { field: 'statuses', value: OPEN_STATUSES },
  { field: 'scheduled_from', value: 'today' },
  { field: 'scheduled_before', value: 'tomorrow' },
]

/**
 * Reads exactly that stored link or bookmark as the "today" view, so it keeps pressing its chip (AUT-2869) and
 * holds the walk-ins too (AUT-2872). Any other schedule filter stays as it is.
 */
export function upgradeDueTodayLink(queryParams: DataTableQueryParams): DataTableQueryParams {
  if (statusScopeSignature(queryParams.filters) !== statusScopeSignature(DUE_TODAY_LINK_FILTERS)) return queryParams
  const others = queryParams.filters.filter((filter) => !WORKSHOP_ORDER_STATUS_SCOPE_FIELDS.includes(filter.field))
  return { ...queryParams, filters: [...others, ...quickFilterApiFilters('today')] }
}

/**
 * Turns the `status` quick filter of the URL into the API filters. Explicit API filters (dashboard links with
 * `filter_statuses`, an order status from the donut) win: the default "open" never narrows them.
 */
export function resolveWorkshopOrderQuickFilter(queryParams: DataTableQueryParams): DataTableQueryParams {
  const rest = queryParams.filters.filter((filter) => filter.field !== 'status')
  const orderStatus = orderStatusValue(queryParams.filters)
  if (hasStatusScope(rest)) return upgradeDueTodayLink({ ...queryParams, filters: rest })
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
