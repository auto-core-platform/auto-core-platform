import { createContext, useContext } from 'react'
import type { CounterOrderStatus } from '@/api/counter-parts'
import { usePartSupplyState, type PartSupplyState } from '@/features/part-supply/part-supply-context'
import { lineState, type LineState } from './sales-order-line-state'
import { missingQuantity, type PartStock } from './sales-order-stock'

type CounterLine = CounterOrderStatus['lines'][number]

export interface SalesOrderSupplyLines {
  /** Lines with a supplier order, by line id. */
  counter: ReadonlyMap<string, CounterLine>
  /** What suppliers still bring, by article. */
  onOrder: ReadonlyMap<string, number>
  /** False while stock or supplier orders are not loaded. */
  known: boolean
  /** Articles whose stock is still on its way while the others are known. */
  pending: ReadonlySet<string>
}

export const NO_SUPPLY: SalesOrderSupplyLines = { counter: new Map(), onOrder: new Map(), known: true, pending: new Set() }

/** Supplier orders of the order on screen; the rows add their own quantity and stock. */
export const SalesOrderSupplyContext = createContext<SalesOrderSupplyLines>(NO_SUPPLY)

export interface StateLine {
  id?: string
  catalogItemId?: string | null
  hasPart: boolean
  quantity: number
  picked: number
}

export function stateOfLine(
  line: StateLine,
  stock: PartStock | undefined,
  supply: SalesOrderSupplyLines,
  deliveries: PartSupplyState | null,
): LineState {
  return lineState({
    hasPart: line.hasPart,
    quantity: line.quantity,
    picked: line.picked,
    short: stock ? missingQuantity(stock) : 0,
    onOrder: supply.onOrder.get(line.catalogItemId ?? '') ?? 0,
    counter: supply.counter.get(line.id ?? ''),
    known: supply.known && !supply.pending.has(line.catalogItemId ?? ''),
    orders: deliveries?.lines.get(line.id ?? '')?.orders,
  })
}

export function useLineState(line: StateLine, stock: PartStock | undefined): LineState {
  const supply = useContext(SalesOrderSupplyContext)
  const deliveries = usePartSupplyState()
  return stateOfLine(line, stock, supply, deliveries)
}
