import type { WorkshopEstimateStatus } from '@/api/workshop-estimates'
import { estimateVersionStatusLabel } from '@/features/workshop/workshop-estimate-decision'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { formatIsoDateOnlyLocalized, formatIsoMonth } from '@/lib/format'
import { i18n } from '@/lib/i18n'
import { formatPickerlStatusLabel, formatStatusLabel, translateEnumWithGenericFallback } from '@/lib/i18n/enum-labels'
import { MAX_LIST_PAGE_SIZE } from '@/lib/list-page-size'
import type { DashboardWidgetEnumFormat, DashboardWidgetTableSource } from '@/features/dashboard-widgets/types'

export function getValueByPath(record: unknown, path: string): unknown {
  if (!record || typeof record !== 'object') return undefined
  const segments = path.split('.')
  let current: unknown = record
  for (const segment of segments) {
    if (!current || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

export function stringifyValue(value: unknown): string {
  if (value == null) return ''
  if (Array.isArray(value)) return value.map((entry) => stringifyValue(entry)).join(', ')
  // Objects are never shown as JSON (ids, internal fields): an empty text falls back to the "no value" display.
  if (typeof value === 'object') return ''
  return String(value)
}

/** Display text of a field value: enum codes get the label the source list shows, everything else is stringified. */
export function formatFieldValue(value: unknown, source: DashboardWidgetTableSource, fieldKey: string): string {
  const text = stringifyValue(value)
  const format: DashboardWidgetEnumFormat | undefined = source.fields.find((field) => field.key === fieldKey)?.enumFormat
  if (!text || !format) return text
  if (format === 'status') return formatStatusLabel(text)
  if (format === 'estimateStatus') return estimateVersionStatusLabel(text as WorkshopEstimateStatus)
  if (format === 'isoMonth') return formatIsoMonth(text)
  // Date-only values arrive as UTC midnight timestamps: the day is read from the text, never shifted by a timezone.
  if (format === 'calendarDay') return formatIsoDateOnlyLocalized(text, i18n.language)
  if (format === 'pickerlStatus') return formatPickerlStatusLabel(text)
  return translateEnumWithGenericFallback('customerType', text)
}

export function toNumber(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export function parseDataTableQueryParams(searchParams: URLSearchParams): DataTableQueryParams {
  const filters: Array<{ field: string; value: string }> = []
  for (const [key, value] of searchParams.entries()) {
    if (key.startsWith('filter_')) {
      filters.push({
        field: key.replace('filter_', ''),
        value,
      })
    }
  }

  const page = Number(searchParams.get('page') ?? 1)
  const pageSize = Number(searchParams.get('pageSize') ?? MAX_LIST_PAGE_SIZE)

  return {
    page: Number.isFinite(page) && page > 0 ? page : 1,
    pageSize: Number.isFinite(pageSize) && pageSize > 0 ? pageSize : MAX_LIST_PAGE_SIZE,
    search: searchParams.get('search') ?? undefined,
    sortField: searchParams.get('sortField') ?? undefined,
    sortDirection:
      searchParams.get('sortDirection') === 'desc'
        ? 'desc'
        : searchParams.get('sortDirection') === 'asc'
          ? 'asc'
          : undefined,
    filters,
  }
}

export function applyClientFiltersAndSort(
  rows: unknown[],
  queryParams: DataTableQueryParams,
  alsoMatch: Readonly<Record<string, string>> = {},
): unknown[] {
  const normalizedSearch = queryParams.search?.trim().toLowerCase()
  const normalizedFilters = queryParams.filters.map((filter) => ({
    ...filter,
    value: filter.value.trim().toLowerCase(),
  }))

  let filtered = rows.filter((row) => {
    if (normalizedSearch) {
      const text = JSON.stringify(row).toLowerCase()
      if (!text.includes(normalizedSearch)) {
        return false
      }
    }

    for (const filter of normalizedFilters) {
      const fields = [filter.field, alsoMatch[filter.field]].filter(Boolean)
      if (!fields.some((field) => stringifyValue(getValueByPath(row, field)).toLowerCase().includes(filter.value))) {
        return false
      }
    }

    return true
  })

  if (queryParams.sortField) {
    const sortField = queryParams.sortField
    const direction = queryParams.sortDirection === 'desc' ? -1 : 1
    filtered = [...filtered].sort((left, right) => {
      const leftValue = getValueByPath(left, sortField)
      const rightValue = getValueByPath(right, sortField)
      const leftNumber = Number(leftValue)
      const rightNumber = Number(rightValue)
      if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
        return (leftNumber - rightNumber) * direction
      }
      return stringifyValue(leftValue).localeCompare(stringifyValue(rightValue)) * direction
    })
  }

  return filtered
}

