import { getLineErrors, lineNetAmount, type SalesOrderItemForm } from './sales-order-form'

export type PriceWarning = 'zero' | 'belowMinimum'

/** A stored line as the server answered it; `below_cost` is its yes/no, the cost itself never arrives. */
export type CheckedLine = { id: string; quantity?: number | string; total?: number | string; below_cost?: boolean }

const cents = (value: number | string | undefined) => Math.round(Number(value) * 100)

/** The answer counts only while the line still has the value the server checked. */
function checkedBelowMinimum(line: SalesOrderItemForm, checked: readonly CheckedLine[]) {
  const stored = checked.find((row) => row.id === line.order_item_id)
  if (!stored?.below_cost) return false
  return cents(stored.quantity) === cents(line.quantity) && cents(stored.total) === cents(lineNetAmount(line))
}

/**
 * AUT-3378: what to say on an order line. A line worth nothing is told apart right away; "below minimum" comes from
 * the server (`resolved` for a picked part that is not stored yet). Gift lines stay allowed, this only warns.
 */
export function linePriceWarning(
  line: SalesOrderItemForm,
  checked: readonly CheckedLine[],
  resolved?: boolean,
): PriceWarning | undefined {
  const errors = getLineErrors(line)
  if (errors.quantity || errors.unit_price || errors.discount) return undefined
  if (cents(lineNetAmount(line)) === 0) return 'zero'
  return resolved || checkedBelowMinimum(line, checked) ? 'belowMinimum' : undefined
}

/** The same for a stored line. */
export function storedPriceWarning(line: { total: number | string; below_cost?: boolean }): PriceWarning | undefined {
  if (cents(line.total) === 0) return 'zero'
  return line.below_cost ? 'belowMinimum' : undefined
}
