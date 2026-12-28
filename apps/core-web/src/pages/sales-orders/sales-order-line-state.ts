import type { CounterOrderStatus } from '@/api/counter-parts'

type CounterLine = CounterOrderStatus['lines'][number]

/** The one statement about the part of an order line (AUT-4741). */
export type LineState =
  | { kind: 'none' | 'collected' | 'ready' | 'prepared' | 'waiting' }
  | { kind: 'missing'; missing: number }
  | { kind: 'ordered'; expected: string | null; late: boolean }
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
  /** Supplier orders on the way for this line. */
  orders?: ReadonlyArray<{ expectedDate: string | null; overdue: boolean }>
}

/** The last delivery counts; one without a day leaves the arrival open. */
function arrival(orders: NonNullable<LineStateInput['orders']>): string | null {
  const days = orders.map((order) => order.expectedDate)
  if (days.includes(null)) return null
  return (days as string[]).sort().at(-1) ?? null
}

/** What a supplier order says about the line, if there is one that still brings something. */
function supplierState({ counter, orders = [] }: LineStateInput): LineState | null {
  if (counter?.state === 'PREPARED') return { kind: 'prepared' }
  if (counter?.state !== 'ORDERED') return null
  return { kind: 'ordered', expected: arrival(orders), late: orders.some((order) => order.overdue) }
}

/**
 * Exactly one statement per part. "Missing" only when neither the free stock nor a supplier order covers it;
 * "ordered" only once the supplier order has gone out.
 */
export function lineState(input: LineStateInput): LineState {
  const { hasPart, quantity, picked, short, onOrder, counter } = input
  if (!hasPart && picked <= 0) return { kind: 'none' }
  if (counter?.state === 'COLLECTED') return { kind: 'collected' }
  if (quantity > 0 && picked >= quantity) return { kind: 'ready' }
  const missing = Math.min(Math.max(short - onOrder, 0), quantity - picked)
  if (missing > 0) return { kind: 'missing', missing }
  return supplierState(input) ?? (picked > 0 ? { kind: 'partly', picked } : { kind: 'waiting' })
}

export type OrderSupply =
  | { kind: 'loading' | 'missing' | 'prepared' | 'available' }
  | { kind: 'ordered'; expected: string | null; late: boolean }

/** The order as a whole: what stands furthest from the counter decides. */
export function orderSupply(states: readonly LineState[]): OrderSupply {
  if (states.some((state) => state.kind === 'missing')) return { kind: 'missing' }
  if (states.some((state) => state.kind === 'prepared')) return { kind: 'prepared' }
  const ordered = states.filter((state) => state.kind === 'ordered')
  if (ordered.length === 0) return { kind: 'available' }
  return {
    kind: 'ordered',
    expected: arrival(ordered.map((state) => ({ expectedDate: state.expected, overdue: state.late }))),
    late: ordered.some((state) => state.late),
  }
}
