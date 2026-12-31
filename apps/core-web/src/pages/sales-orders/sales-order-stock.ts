import { useState } from 'react'
import { useAuthSession } from '@/api/auth-session'
import { useInventoryStockAtSite } from '@/api/inventory'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { InventoryItem, SalesOrder, SalesOrderItem } from '@/api/types'

/** An order line as far as stock matters: form rows and stored lines both fit. */
export interface StockLine {
  catalog_item_id?: string | null
  quantity: number | string
  picked_quantity?: number | string | null
  reserved_quantity?: number | string | null
}

/** Another order's claim on a part at the site. */
export interface SalesHold {
  order_id: string
  order_number: string
  quantity: number
}

export interface PartStock {
  /** Other orders holding the part; absent when none does. */
  heldBy?: SalesHold[]
  /** Open stock at the site plus what this order has already picked or reserved. */
  available: number
  /** Quantity of all lines of the part together. */
  required: number
}

const positive = (value: number | string | null | undefined) => Math.max(0, Number(value) || 0)
/** Quantities have three decimals; sums of them must not leave a rest like 0.0000001. */
export const roundQuantity = (value: number) => Math.round(value * 1000) / 1000

export const missingQuantity = ({ available, required }: PartStock) =>
  Math.max(0, roundQuantity(required - available))

/** Sums the lines per part; parts without a known stock figure are left out (free-text lines, still loading). */
export function partStocks(
  lines: readonly StockLine[],
  openStock: ReadonlyMap<string, number>,
  holds: ReadonlyMap<string, readonly SalesHold[]> = new Map(),
  /** The order on screen: its own claim is not another order's. */
  orderId?: string,
): Map<string, PartStock> {
  const totals = new Map<string, { required: number; own: number }>()
  for (const line of lines) {
    if (!line.catalog_item_id) continue
    const total = totals.get(line.catalog_item_id) ?? { required: 0, own: 0 }
    total.required = roundQuantity(total.required + positive(line.quantity))
    total.own = roundQuantity(total.own + positive(line.picked_quantity) + positive(line.reserved_quantity))
    totals.set(line.catalog_item_id, total)
  }
  const stocks = new Map<string, PartStock>()
  for (const [id, { required, own }] of totals) {
    const open = openStock.get(id)
    if (open === undefined) continue
    const heldBy = holds.get(id)?.filter((hold) => hold.order_id !== orderId)
    stocks.set(id, { required, available: roundQuantity(open + own), ...(heldBy?.length ? { heldBy } : {}) })
  }
  return stocks
}

export interface SalesOrderStock {
  stocks: Map<string, PartStock>
  loading: boolean
  /** Parts just added: the others keep their figures, these have none until the request answers. */
  pending: ReadonlySet<string>
  /** No figures could be loaded. */
  failed: boolean
  retry: () => void
}

/** Stock of the lines' parts at the order's site, in one request for all lines. Needs `stock.read`. */
function useSalesOrderStock(
  siteId: string | null | undefined,
  lines: readonly StockLine[],
  /** Known figures (e.g. from the part search) shown until the request answers. */
  fallback: Readonly<Record<string, number>> = {},
  orderId?: string,
): SalesOrderStock {
  const access = useAccess()
  const ids = lines.flatMap((line) => (line.catalog_item_id ? [line.catalog_item_id] : []))
  const { data, isLoading, isError, isPlaceholderData, refetch } = useInventoryStockAtSite(siteId ?? '', ids, can(access, 'stock.read'))
  const loaded = data ?? []
  const openStock = new Map<string, number>(Object.entries(fallback))
  for (const row of loaded) openStock.set(row.catalog_item_id, Number(row.quantity_available))
  const holds = new Map(loaded.map((row) => [row.catalog_item_id, row.sales_holds]))
  return {
    stocks: partStocks(lines, openStock, holds, orderId),
    loading: isLoading,
    pending: new Set(isPlaceholderData ? ids.filter((id) => !openStock.has(id)) : []),
    failed: isError && !data,
    retry: () => void refetch(),
  }
}

/**
 * Stock of a stored order's lines. An invoiced, delivered or cancelled order has nothing left to supply (the stock of the
 * first two is deducted already), so it gets no figures and therefore no shortage.
 */
export function useOpenSalesOrderStock(order: SalesOrder): SalesOrderStock {
  const closed = ['INVOICED', 'DELIVERED', 'CANCELLED'].includes(order.status)
  return useSalesOrderStock(order.site_id, closed ? [] : order.items, {}, order.id)
}

/** Stock of the line editor: the stored order's site (a new order: the active site), pre-filled from the part search. */
export function useSalesOrderLineStocks(
  siteId: string | null | undefined,
  items: ReadonlyArray<StockLine & { order_item_id?: string }>,
  storedItems: Readonly<Record<string, SalesOrderItem>> = {},
  orderId?: string,
) {
  const [searchStock, setSearchStock] = useState<Record<string, number>>({})
  const activeSiteId = useAuthSession().data?.activeSiteId
  const { stocks } = useSalesOrderStock(
    siteId ?? activeSiteId,
    items.map((item) => ({
      catalog_item_id: item.catalog_item_id,
      quantity: item.quantity,
      picked_quantity: storedItems[item.order_item_id ?? '']?.picked_quantity,
      reserved_quantity: storedItems[item.order_item_id ?? '']?.reserved_quantity,
    })),
    searchStock,
    orderId,
  )
  const rememberPart = (part: InventoryItem) =>
    setSearchStock((prev) => ({ ...prev, [part.id]: Number(part.quantity_available ?? 0) }))
  return { stocks, rememberPart }
}
