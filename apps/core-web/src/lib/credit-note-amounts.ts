import { parseCreditQuantity } from '@/lib/credit-note-quantity'

export type CreditLineAmounts = { unitPrice: number; taxRate: number; net: number }

type RemainingBalance = { remainingQuantity: string; remainingGross: string }

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** Reads unit price, VAT rate and net amount from a credit line snapshot; null when the snapshot is missing or incomplete. */
export function readCreditLineAmounts(snapshot: unknown): CreditLineAmounts | null {
  if (typeof snapshot !== 'object' || snapshot === null) return null
  const record = snapshot as Record<string, unknown>
  const unitPrice = toFiniteNumber(record.unit_price)
  const taxRate = toFiniteNumber(record.tax_rate)
  const net = toFiniteNumber(record.net)
  if (unitPrice === null || taxRate === null || net === null) return null
  return { unitPrice, taxRate, net }
}

/** Expected gross of crediting `quantity` of a line: the remaining gross pro rata, exact when crediting everything left. */
export function previewLineGross(quantity: string, remaining: RemainingBalance): number {
  const credited = parseCreditQuantity(quantity)
  const remainingQuantity = Number(remaining.remainingQuantity)
  const remainingGross = Number(remaining.remainingGross)
  if (credited === null || !(remainingQuantity > 0) || !Number.isFinite(remainingGross)) return 0
  if (credited >= remainingQuantity) return remainingGross
  return Math.round((remainingGross * credited * 100) / remainingQuantity) / 100
}

export function sumGross(lines: ReadonlyArray<{ remainingGross: string }>): number {
  return lines.reduce((sum, line) => sum + (toFiniteNumber(line.remainingGross) ?? 0), 0)
}

/** Expected gross of all typed partial lines; lines with a quantity error count as 0. */
export function sumPartialPreview(
  lines: ReadonlyArray<RemainingBalance & { originalItemId: string; quantity: string }>,
  errors: ReadonlyMap<string, unknown>,
): number {
  return lines.reduce(
    (sum, line) => (errors.has(line.originalItemId) ? sum : sum + previewLineGross(line.quantity, line)),
    0,
  )
}
