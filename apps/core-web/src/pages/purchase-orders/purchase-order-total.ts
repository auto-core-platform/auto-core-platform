import { formatCurrency } from '@/lib/format'

interface PurchaseOrderValueLine {
  quantity: string | number
  quantity_received: string | number
  unit_cost?: string | number | null
}

function toNumber(value: string | number | null | undefined): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function hasCost(line: PurchaseOrderValueLine): boolean {
  return line.unit_cost !== null && line.unit_cost !== undefined
}

/** Net value of one line: ordered quantity x unit cost; null while the cost is missing (never 0). */
export function purchaseOrderLineTotal(line: PurchaseOrderValueLine): number | null {
  return hasCost(line) ? toNumber(line.quantity) * toNumber(line.unit_cost) : null
}

/** Net value of the priced lines (unpriced lines are counted separately). */
export function purchaseOrderTotal(lines: readonly PurchaseOrderValueLine[]): number {
  return lines.reduce((sum, line) => sum + (purchaseOrderLineTotal(line) ?? 0), 0)
}

/** Net value of what is not delivered yet. */
export function purchaseOrderOpenValue(lines: readonly PurchaseOrderValueLine[]): number {
  return lines.reduce(
    (sum, line) => sum + Math.max(toNumber(line.quantity) - toNumber(line.quantity_received), 0) * (hasCost(line) ? toNumber(line.unit_cost) : 0),
    0,
  )
}

/** Line value for display: "—" while the cost is missing, never "€ 0,00". */
export function formatLineTotal(total: number | null): string {
  return total === null ? '—' : formatCurrency(total)
}
