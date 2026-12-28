import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useCounterStatus, type CounterOrderStatus } from '@/api/counter-parts'
import type { SalesOrder } from '@/api/types'
import { isSalesOrderIssued } from '@/features/actions/action-role-predicates'
import { usePartSupplyState } from '@/features/part-supply/part-supply-context'
import { isSalesQuoteStatus } from '@/lib/sales-quote-status'
import { orderSupply, type LineState, type OrderSupply } from './sales-order-line-state'
import { useOpenSalesOrderStock, type PartStock } from './sales-order-stock'
import { NO_SUPPLY, stateOfLine, type SalesOrderSupplyLines } from './sales-order-supply-context'

export interface SalesOrderSupply {
  /** For the rows, see `SalesOrderSupplyContext`. */
  lines: SalesOrderSupplyLines
  supply: OrderSupply
  /** Parts that nothing covers, each once. */
  missing: Array<{ item: SalesOrder['items'][number]; stock: PartStock }>
  anyInStock: boolean
  /** The supplier order that still has to be sent. */
  preparedOrderId: string | null
  /** Loads the parts status again; null unless it could not be loaded. */
  retry: (() => void) | null
}

function supplyLines(
  status: CounterOrderStatus | undefined,
  items: SalesOrder['items'],
  stock: Pick<SalesOrderSupplyLines, 'known' | 'pending'>,
): SalesOrderSupplyLines {
  if (!status) return { ...NO_SUPPLY, ...stock }
  const counter = new Map(status.lines.map((line) => [line.salesOrderItemId, line]))
  const onOrder = new Map<string, number>()
  for (const { id, catalog_item_id: article } of items) {
    if (article) onOrder.set(article, (onOrder.get(article) ?? 0) + Number(counter.get(id)?.onOrderQuantity ?? 0))
  }
  return { counter, onOrder, ...stock }
}

function missingParts(items: SalesOrder['items'], states: readonly LineState[], stocks: ReadonlyMap<string, PartStock>) {
  const seen = new Set<string>()
  return items.flatMap((item, index) => {
    const stock = stocks.get(item.catalog_item_id ?? '')
    if (states[index].kind !== 'missing' || !stock || seen.has(item.catalog_item_id!)) return []
    seen.add(item.catalog_item_id!)
    return [{ item, stock }]
  })
}

/** Supplier orders and stock together: both must be there before anything can be said about a part. */
function useSupplyData(order: SalesOrder) {
  const access = useAccess()
  const open = order.status !== 'CANCELLED' && !isSalesOrderIssued(order) && !isSalesQuoteStatus(order.status)
  const asked = open && can(access, 'sales.order.read')
  const { data: status, isError, refetch } = useCounterStatus(order.id, asked)
  const stock = useOpenSalesOrderStock(order)
  const statusFailed = asked && isError && !status
  const failed = statusFailed || stock.failed
  const known = !failed && !stock.loading && (!asked || Boolean(status))
  const retry = () => {
    if (statusFailed) void refetch()
    if (stock.failed) stock.retry()
  }
  return { open, status, stocks: stock.stocks, pending: stock.pending, known, retry: failed ? retry : null }
}

/** Where the parts of a stored order stand: one answer for the rows, the notice and the main action (AUT-4741). */
export function useSalesOrderSupply(order: SalesOrder): SalesOrderSupply {
  const { open, status, stocks, pending, known, retry } = useSupplyData(order)
  const deliveries = usePartSupplyState()
  const lines = supplyLines(status, order.items, { known, pending })
  const states = order.items.map((item) =>
    stateOfLine(
      {
        id: item.id,
        catalogItemId: item.catalog_item_id,
        hasPart: Boolean(item.catalog_item_id),
        quantity: Number(item.quantity),
        picked: Number(item.picked_quantity ?? 0),
      },
      stocks.get(item.catalog_item_id ?? ''),
      lines,
      deliveries,
    ),
  )
  const supply = orderSupply(states)
  return {
    lines,
    supply: supply.kind === 'unknown' && !retry ? { kind: 'loading' } : supply,
    missing: open ? missingParts(order.items, states, stocks) : [],
    anyInStock: [...stocks.values()].some((stock) => stock.available > 0),
    preparedOrderId: status?.lines.find((line) => line.preparedOrderId)?.preparedOrderId ?? null,
    // With nothing left to bring, the failed request is of no interest.
    retry: supply.kind === 'unknown' ? retry : null,
  }
}
