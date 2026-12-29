import type { CounterOrderStatus } from '@/api/counter-parts'
import { roundQuantity } from './sales-order-stock'

type CounterLine = CounterOrderStatus['lines'][number]

/** On the way from a supplier. */
interface Ordered {
  kind: 'ordered'
  /** Day of the last delivery; null when one has no day, undefined while the deliveries are not loaded. */
  expected: string | null | undefined
  /** First day that has passed without the delivery; null while nothing is late. */
  overdueSince: string | null
}

/** The one statement about the part of an order line (AUT-4741). */
export type LineState =
  | { kind: 'none' | 'unknown' | 'collected' | 'ready' | 'prepared' | 'waiting' }
  | { kind: 'missing'; missing: number }
  | Ordered
  | { kind: 'partly'; picked: number }

export interface LineStateInput {
  /** False for labor and free text. */
  hasPart: boolean
  quantity: number
  picked: number
  /** What the free stock of the site does not cover, over all lines of the part; 0 while unknown. */
  short: number
  /** What a supplier still brings for the part, prepared orders included. */
  onOrder: number
  counter?: Pick<CounterLine, 'state'>
  /** False while stock or supplier orders are loading or could not be loaded: nothing may be called missing then. */
  known: boolean
  /** Supplier orders on the way for this line; undefined while they are loading or could not be loaded. */
  orders?: ReadonlyArray<{ expectedDate: string | null; overdue: boolean }>
}

/** The last delivery counts; one that is not loaded or has no day leaves the arrival open. */
function arrival(days: ReadonlyArray<string | null | undefined>): string | null | undefined {
  if (days.includes(undefined)) return undefined
  if (days.includes(null)) return null
  return (days as string[]).sort().at(-1) ?? null
}

const firstDay = (days: ReadonlyArray<string | null>) => days.filter((day) => day !== null).sort()[0] ?? null

/** What a supplier order says about the line, if there is one that still brings something. */
function supplierState({ counter, orders }: LineStateInput): LineState | null {
  if (counter?.state === 'PREPARED') return { kind: 'prepared' }
  if (counter?.state !== 'ORDERED') return null
  return {
    kind: 'ordered',
    expected: orders && arrival(orders.map((order) => order.expectedDate)),
    overdueSince: firstDay((orders ?? []).filter((order) => order.overdue).map((order) => order.expectedDate)),
  }
}

/**
 * Exactly one statement per part. "Missing" only when neither the free stock nor a supplier order covers it;
 * "ordered" only once the supplier order has gone out.
 */
export function lineState(input: LineStateInput): LineState {
  const { hasPart, quantity, picked, short, onOrder, counter, known } = input
  const rest = roundQuantity(quantity - picked)
  if (!hasPart && picked <= 0) return { kind: 'none' }
  if (counter?.state === 'COLLECTED') return { kind: 'collected' }
  if (quantity > 0 && rest <= 0) return { kind: 'ready' }
  if (!known) return { kind: 'unknown' }
  const missing = Math.min(roundQuantity(short - onOrder), rest)
  if (missing > 0) return { kind: 'missing', missing }
  return supplierState(input) ?? (picked > 0 ? { kind: 'partly', picked } : { kind: 'waiting' })
}

export type OrderSupply =
  | { kind: 'loading' | 'unknown' | 'missing' | 'prepared' | 'available' }
  | Ordered

/** The order as a whole: what stands furthest from the counter decides. */
export function orderSupply(states: readonly LineState[]): OrderSupply {
  if (states.some((state) => state.kind === 'unknown')) return { kind: 'unknown' }
  if (states.some((state) => state.kind === 'missing')) return { kind: 'missing' }
  if (states.some((state) => state.kind === 'prepared')) return { kind: 'prepared' }
  const ordered = states.filter((state) => state.kind === 'ordered')
  if (ordered.length === 0) return { kind: 'available' }
  return {
    kind: 'ordered',
    expected: arrival(ordered.map((state) => state.expected)),
    overdueSince: firstDay(ordered.map((state) => state.overdueSince)),
  }
}
