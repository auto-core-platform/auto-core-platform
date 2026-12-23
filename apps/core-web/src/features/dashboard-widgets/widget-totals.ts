import type { WidgetAggregate } from '@/features/dashboard-widgets/widget-aggregate'
import type { DashboardWidget } from '@/features/dashboard-widgets/types'

/** The rows a widget shows, with how they relate to the server's total for the request. */
export type WidgetData = {
  /** The rows after the widget's own client-side filters. */
  rows: unknown[]
  /** The rows the request returned, before those filters. */
  fetchedCount: number
  /** The matches the server reports for the request (`meta.total`). */
  total: number
  /** The client narrows the rows by a `filter_*` value or a search the server total does not reflect. */
  hasClientFilters: boolean
  /** `filter_*` fields of the widget href its source does not know: the numbers would not match the list. */
  unsupportedFilters: string[]
  /** Server totals over every match; then there are no rows and nothing is partial. */
  aggregate?: WidgetAggregate
}

/** The request returned only one page of a longer result, so anything computed from the rows alone is partial. */
export function isTruncated({ fetchedCount, total }: Pick<WidgetData, 'fetchedCount' | 'total'>): boolean {
  return total > fetchedCount
}

/** How many matches a widget's body stands for. */
export function matchCount(data: Pick<WidgetData, 'rows' | 'aggregate'>): number {
  return data.aggregate?.count ?? data.rows.length
}

/**
 * The number a count widget shows. Over a truncated page the server's total is exact only when nothing narrowed the
 * rows on the client: nothing the server total does not reflect (`filter_*` values, a search the API request does not
 * carry) and no row dropped.
 * Otherwise only a lower bound is known, and the widget says so.
 */
export function widgetCount(data: WidgetData): { value: number; isLowerBound: boolean } {
  if (!isTruncated(data)) return { value: data.rows.length, isLowerBound: false }
  if (!data.hasClientFilters && data.rows.length === data.fetchedCount) return { value: data.total, isLowerBound: false }
  return { value: data.rows.length, isLowerBound: true }
}

/**
 * Sums and groups are computed from the fetched rows where the server has no totals for them: over a longer result they
 * would be partial, so the widget shows none (AUT-2850).
 */
export function isWithheldResult(widget: DashboardWidget, data: WidgetData): boolean {
  if (!isTruncated(data)) return false
  if (widget.displayType === 'donut') return true
  return widget.displayType === 'metric' && widget.metricCalculation === 'sum' && Boolean(widget.metricField)
}

/** A count that the widget's own filters narrowed over a truncated page is only a lower bound, and says so. */
export function isPartialResult(widget: DashboardWidget, data: WidgetData): boolean {
  return widget.displayType === 'metric' && !isWithheldResult(widget, data) && widgetCount(data).isLowerBound
}

/** A metric over a complete empty result is a real zero ("0" or a zero amount), not "no data". */
export function isZeroMetric(widget: DashboardWidget, data: WidgetData): boolean {
  return widget.displayType === 'metric' && matchCount(data) === 0 && !isTruncated(data)
}
