import { parseCreditQuantity } from '@/lib/credit-note-quantity'

export type CreditLineAmounts = { unitPrice: number; taxRate: number; net: number }

type RemainingBalance = {
  remainingQuantity: string
  remainingGross: string
  /** With these, the preview credits the original unit price capped at what is left, as the server does. */
  remainingNet?: string
  remainingTax?: string
  originalQuantity?: string
  originalNet?: string
  originalTax?: string
}

const roundCents = (value: number) => Math.round(value * 100) / 100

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

/** Gross of crediting `credited` units at the original unit price, capped at the remaining net and VAT (server rule). */
function previewAtOriginalPrice(credited: number, remaining: RemainingBalance): number | null {
  const { remainingNet, remainingTax, originalQuantity, originalNet, originalTax } = remaining
  const originalQty = Number(originalQuantity)
  if (remainingNet === undefined || remainingTax === undefined || originalNet === undefined) return null
  if (!(originalQty > 0) || originalTax === undefined) return null
  // Negative lines (deposit return, discount line) keep their sign; the caps compare magnitudes.
  const sign = Number(originalNet) < 0 ? -1 : 1
  const cap = (value: number, limit: string) => Math.min(Math.abs(value), Math.abs(Number(limit)))
  const net = sign * cap(roundCents((Number(originalNet) * credited) / originalQty), remainingNet)
  const tax = sign * cap(roundCents((Number(originalTax) * credited) / originalQty), remainingTax)
  return roundCents(net + tax)
}

/** Expected gross of crediting `quantity` of a line: exact when crediting everything left, else at the original unit price capped at the remainder (pro rata when the original line is unknown). */
export function previewLineGross(quantity: string, remaining: RemainingBalance): number {
  const credited = parseCreditQuantity(quantity)
  const remainingQuantity = Number(remaining.remainingQuantity)
  const remainingGross = Number(remaining.remainingGross)
  if (credited === null || !(remainingQuantity > 0) || !Number.isFinite(remainingGross)) return 0
  if (credited >= remainingQuantity) return remainingGross
  return previewAtOriginalPrice(credited, remaining) ?? roundCents((remainingGross * credited) / remainingQuantity)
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
