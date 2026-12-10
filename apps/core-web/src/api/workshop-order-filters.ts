import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { resolveRelativeDay } from '@/lib/relative-day'

/** Filters the order list API applies itself; `scheduled_*` accept `today` / `tomorrow` (dashboard links stay current). */
export const WORKSHOP_ORDER_EXACT_FILTER_MAP = {
  customer_id: 'customerId',
  vehicle_id: 'vehicleId',
  statuses: 'statuses',
  estimate_state: 'estimateStates',
  scheduled_from: 'scheduledFrom',
  scheduled_before: 'scheduledBefore',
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
