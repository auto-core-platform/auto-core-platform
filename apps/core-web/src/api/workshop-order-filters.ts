import type { DataTableQueryParams, FilterParam } from '@/hooks/useDataTableQuery'
import { resolveRelativeDay } from '@/lib/relative-day'

/** Filters the order list API applies itself; `scheduled_*` accept `today` / `tomorrow` (dashboard links stay current). */
export const WORKSHOP_ORDER_EXACT_FILTER_MAP = {
  customer_id: 'customerId',
  vehicle_id: 'vehicleId',
  statuses: 'statuses',
  estimate_state: 'estimateStates',
  scheduled_from: 'scheduledFrom',
  scheduled_before: 'scheduledBefore',
  waiting_tasks: 'waitingTasks',
}

/** The query with `today` / `tomorrow` in the schedule filters replaced by the instant of that local midnight. */
export function resolveWorkshopOrderDays(queryParams: DataTableQueryParams): DataTableQueryParams {
  return {
    ...queryParams,
    filters: queryParams.filters.map((filter) =>
      filter.field.startsWith('scheduled_') ? { ...filter, value: resolveRelativeDay(filter.value) } : filter,
    ),
  }
}

export const WORKSHOP_ORDER_QUICK_FILTERS = ['open', 'today', 'waiting', 'ready', 'all'] as const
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
    case 'ready':
      return [{ field: 'statuses', value: 'COMPLETED' }]
    case 'all':
      return []
  }
}

/**
 * Turns the `status` quick filter of the URL into the API filters. Explicit API filters (dashboard links with
 * `filter_statuses`, customer or vehicle pages) win: the default "open" never narrows them.
 */
export function resolveWorkshopOrderQuickFilter(queryParams: DataTableQueryParams): DataTableQueryParams {
  const quick = parseWorkshopOrderQuickFilter(queryParams.filters.find((filter) => filter.field === 'status')?.value)
  const rest = queryParams.filters.filter((filter) => filter.field !== 'status')
  const explicit = rest.some((filter) => filter.field in WORKSHOP_ORDER_EXACT_FILTER_MAP && filter.field !== 'estimate_state')
  return { ...queryParams, filters: explicit ? rest : [...rest, ...quickFilterApiFilters(quick)] }
}
