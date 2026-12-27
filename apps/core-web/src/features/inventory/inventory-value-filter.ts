import type { InventoryValueFilter } from '@/api/inventory-value'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const KEYS = ['date', 'legalEntityId', 'siteId'] as const

/** Reads the filter from the URL; a hand-edited value the API would refuse is dropped. */
export function parseInventoryValueFilter(params: URLSearchParams): InventoryValueFilter {
  const date = params.get('date')
  const id = (value: string | null) => (value && UUID.test(value) ? value : undefined)
  return {
    date: date && DAY.test(date) ? date : undefined,
    legalEntityId: id(params.get('legalEntityId')),
    siteId: id(params.get('siteId')),
  }
}

/** The URL with exactly this filter; other parameters stay. */
export function withInventoryValueFilter(params: URLSearchParams, filter: InventoryValueFilter): URLSearchParams {
  const next = new URLSearchParams(params)
  for (const key of KEYS) {
    const value = filter[key]
    if (value) next.set(key, value)
    else next.delete(key)
  }
  return next
}
