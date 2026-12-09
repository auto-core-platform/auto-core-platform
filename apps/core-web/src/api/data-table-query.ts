import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { clampPageSize } from '@/lib/list-page-size'

interface BuildDataTableUrlOptions {
  sortFieldMap?: Record<string, string>
  searchFallbackFilterFields?: string[]
  exactFilterMap?: Record<string, string>
  /** Cap of the endpoint; the page size is never sent above it. */
  maxPageSize?: number
  /** Fixed extra query params appended as given (e.g. a server-side kind filter). */
  extraParams?: Record<string, string>
}

/** The search text of a list: the search box, else the first non-empty fallback filter (old links and saved views). */
export function resolveListSearch(queryParams: DataTableQueryParams, fallbackFilterFields?: string[]) {
  const searchFallback = fallbackFilterFields
    ?.map((field) => queryParams.filters.find((f) => f.field === field)?.value)
    .find(Boolean)
  return typeof queryParams.search === 'string' && queryParams.search.trim() !== '' ? queryParams.search : searchFallback
}

export function resolveCustomFieldCursorQuery(
  query: DataTableQueryParams,
  hasCustomFilters: boolean,
  supportsSort: (sortField?: string) => boolean,
): DataTableQueryParams {
  // Custom filters are cursor-only. A saved offset sort falls back to the default cursor ordering.
  return hasCustomFilters && !supportsSort(query.sortField)
    ? { ...query, sortField: undefined, sortDirection: undefined }
    : query
}

export function buildDataTableUrl(
  baseUrl: string,
  queryParams?: DataTableQueryParams,
  options: BuildDataTableUrlOptions = {},
) {
  if (!queryParams) return baseUrl

  const params = new URLSearchParams()
  params.append('page', String(queryParams.page))
  params.append('pageSize', String(clampPageSize(queryParams.pageSize, options.maxPageSize)))

  if (queryParams.sortDirection) {
    params.append('sortDirection', queryParams.sortDirection)
  }
  if (queryParams.sortField) {
    const mappedSortField =
      options.sortFieldMap?.[queryParams.sortField] ?? queryParams.sortField
    params.append('sortField', mappedSortField)
  }

  const search = resolveListSearch(queryParams, options.searchFallbackFilterFields)
  if (search) {
    params.append('search', search)
  }

  if (options.exactFilterMap) {
    for (const [field, queryName] of Object.entries(options.exactFilterMap)) {
      const value = queryParams.filters.find((f) => f.field === field)?.value
      if (value) {
        params.append(queryName, value)
      }
    }
  }

  for (const [name, value] of Object.entries(options.extraParams ?? {})) {
    params.append(name, value)
  }

  const query = params.toString()
  if (!query) {
    return baseUrl
  }
  const sep = baseUrl.includes('?') ? '&' : '?'
  return `${baseUrl}${sep}${query}`
}
