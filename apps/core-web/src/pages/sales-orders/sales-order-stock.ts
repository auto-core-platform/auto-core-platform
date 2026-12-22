import { useInventoryStockAtSiteBatched } from '@/api/inventory'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'

/** An order line as far as stock matters: form rows and stored lines both fit. */
export interface StockLine {
  catalog_item_id?: string | null
  quantity: number | string
  picked_quantity?: number | string | null
}

export interface PartStock {
  /** Open stock at the site plus what this order has already picked. */
  available: number
  /** Quantity of all lines of the part together. */
  required: number
}

const positive = (value: number | string | null | undefined) => Math.max(0, Number(value) || 0)
const roundQuantity = (value: number) => Math.round(value * 1000) / 1000

export const missingQuantity = ({ available, required }: PartStock) =>
  Math.max(0, roundQuantity(required - available))

/** Sums the lines per part; parts without a known stock figure are left out (free-text lines, still loading). */
export function partStocks(
  lines: readonly StockLine[],
  openStock: ReadonlyMap<string, number>,
): Map<string, PartStock> {
  const totals = new Map<string, { required: number; picked: number }>()
  for (const line of lines) {
    if (!line.catalog_item_id) continue
    const total = totals.get(line.catalog_item_id) ?? { required: 0, picked: 0 }
    total.required = roundQuantity(total.required + positive(line.quantity))
    total.picked = roundQuantity(total.picked + positive(line.picked_quantity))
    totals.set(line.catalog_item_id, total)
  }
  const stocks = new Map<string, PartStock>()
  for (const [id, { required, picked }] of totals) {
    const open = openStock.get(id)
    if (open !== undefined) stocks.set(id, { required, available: roundQuantity(open + picked) })
  }
  return stocks
}

/** Stock of the lines' parts at the order's site, in one request for all lines. Needs `stock.read`. */
export function useSalesOrderStock(
  siteId: string | null | undefined,
  lines: readonly StockLine[],
  /** Known figures (e.g. from the part search) shown until the request answers. */
  fallback: Readonly<Record<string, number>> = {},
): Map<string, PartStock> {
  const access = useAccess()
  const ids = lines.flatMap((line) => (line.catalog_item_id ? [line.catalog_item_id] : []))
  const loaded = useInventoryStockAtSiteBatched(siteId ?? '', ids, can(access, 'stock.read'))
  const openStock = new Map<string, number>(Object.entries(fallback))
  for (const row of loaded) openStock.set(row.catalog_item_id, Number(row.quantity_available))
  return partStocks(lines, openStock)
}
