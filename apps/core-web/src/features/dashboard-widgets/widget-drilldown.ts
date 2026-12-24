import type { DashboardWidgetFieldDefinition, DashboardWidgetTableSource } from '@/features/dashboard-widgets/types'

/** Fields a donut can group by: categorical, and the source list can filter by them (so a segment opens exactly its rows). */
export function groupableFields(source: DashboardWidgetTableSource): DashboardWidgetFieldDefinition[] {
  return source.fields.filter((field) => field.type === 'categorical' && field.listFilter !== false)
}

/** Whether the source list filters by `field=value`; a segment that it cannot filter is not clickable. */
export function canDrillDown(source: DashboardWidgetTableSource, fieldKey: string, value: string): boolean {
  // Lists read an empty filter as no filter: the segment of rows without a value would open everything.
  if (value === '') return false
  const listFilter = source.fields.find((field) => field.key === fieldKey)?.listFilter
  if (listFilter === undefined) return true
  return listFilter === false ? false : listFilter(value)
}

/** The list URL of one donut segment: the widget list with the segment's value as the list filters by it. */
export function segmentHref(href: string, field: string, value: string, listParam = `filter_${field}`): string {
  const url = new URL(href, 'http://localhost')
  url.searchParams.set(listParam, value)
  return `${url.pathname}${url.search}`
}
