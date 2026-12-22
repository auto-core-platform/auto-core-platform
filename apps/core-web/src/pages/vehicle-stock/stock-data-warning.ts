import { getErrorBody, getErrorCode } from '@/lib/error-utils'

const STOCK_DATA_DIFFERS_CODE = 'VEHICLE_PURCHASE_STOCK_DATA_DIFFERS'

type StockDataDiff = {
  field: 'year' | 'make' | 'model' | 'plate' | 'mileage'
  current: string
  incoming: string
}

/** What taking over a known vehicle would change, as the API reports it. */
export type StockDataWarning = {
  diffs: StockDataDiff[]
  owner: { owner: string; seller: string } | null
  /** Set when the purchase has no plate of its own, so the stored one stays. */
  keptPlate: string | null
  openOrders: { id: string; number: string }[]
}

const DIFF_FIELDS = [
  ['year', 'Year'],
  ['make', 'Make'],
  ['model', 'Model'],
  ['plate', 'Plate'],
  ['mileage', 'Mileage'],
] as const

/** Reads a "known vehicle differs" error; null for any other error. */
export function readStockDataWarning(error: unknown): StockDataWarning | null {
  if (getErrorCode(error) !== STOCK_DATA_DIFFERS_CODE) return null
  // The API forwards the allowlisted values as top-level fields (and mirrors them under `params`).
  const body: Record<string, unknown> = { ...getErrorBody(error)?.params, ...getErrorBody(error) }
  const read = (key: string) => (typeof body[key] === 'string' ? body[key] : '')

  const diffs = DIFF_FIELDS.map(([field, suffix]) => ({
    field,
    current: read(`current${suffix}`),
    incoming: read(`new${suffix}`),
  })).filter((diff) => diff.incoming !== '' && diff.current !== diff.incoming)

  return {
    diffs,
    owner: read('currentOwner') ? { owner: read('currentOwner'), seller: read('sellerName') } : null,
    keptPlate: read('currentPlate') && !read('newPlate') ? read('currentPlate') : null,
    openOrders: body.openOrders ? JSON.parse(read('openOrders')) : [],
  }
}
