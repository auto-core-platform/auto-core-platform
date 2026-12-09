interface PurchaseOrderValueLine {
  quantity: string | number
  quantity_received: string | number
  unit_cost?: string | number | null
}

function toNumber(value: string | number | null | undefined): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

/** Net value of one line: ordered quantity x unit cost. */
export function purchaseOrderLineTotal(line: PurchaseOrderValueLine): number {
  return toNumber(line.quantity) * toNumber(line.unit_cost)
}

/** Net value of all lines. */
export function purchaseOrderTotal(lines: readonly PurchaseOrderValueLine[]): number {
  return lines.reduce((sum, line) => sum + purchaseOrderLineTotal(line), 0)
}

/** Net value of what is not delivered yet. */
export function purchaseOrderOpenValue(lines: readonly PurchaseOrderValueLine[]): number {
  return lines.reduce(
    (sum, line) => sum + Math.max(toNumber(line.quantity) - toNumber(line.quantity_received), 0) * toNumber(line.unit_cost),
    0,
  )
}
