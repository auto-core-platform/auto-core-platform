import { previewLineGross } from '@/lib/credit-note-amounts'
import { parseCreditQuantity, validateCreditQuantity, type CreditQuantityValidation } from '@/lib/credit-note-quantity'
import { parseDecimalInput, toApiDecimalString } from '@/lib/decimal-input'
import { formatCurrency } from '@/lib/utils'

/** One row of the price-reduction table: either a net reduction (`value`) or a returned `quantity`. */
export type AmountCreditLine = {
  originalItemId: string
  description: string
  taxRate: number
  remainingQuantity: string
  remainingNet: string
  remainingTax: string
  remainingGross: string
  originalQuantity?: string
  originalNet?: string
  originalTax?: string
  value: string
  quantity: string
}

export type AmountValidation =
  | { key: 'creditNotes.validation.invalidAmount' }
  | { key: 'creditNotes.validation.exceedsRemainingAmount'; params: { remaining: string } }
  | CreditQuantityValidation

const roundCents = (value: number) => Math.round(value * 100) / 100

/** Net amount in euros a typed value stands for. Null when unusable. */
export function resolveNetAmount(value: string): number | null {
  const parsed = parseDecimalInput(value)
  return parsed === null || parsed <= 0 ? null : roundCents(parsed)
}

export function validateNetAmount(line: Pick<AmountCreditLine, 'value' | 'remainingNet'>): AmountValidation | null {
  const net = resolveNetAmount(line.value)
  if (net === null || net <= 0) return { key: 'creditNotes.validation.invalidAmount' }
  if (net > Number(line.remainingNet)) {
    return {
      key: 'creditNotes.validation.exceedsRemainingAmount',
      params: { remaining: formatCurrency(Number(line.remainingNet)) },
    }
  }
  return null
}

/** Error of whatever is typed in the row; null when the row is empty or valid. */
export function validateAmountRow(line: AmountCreditLine): AmountValidation | null {
  if (line.quantity.trim()) return validateCreditQuantity(line.quantity, line.remainingQuantity)
  return line.value.trim() ? validateNetAmount(line) : null
}

/** Expected gross of crediting `net` on a line: VAT at the line rate, exact remaining gross when everything left is credited. */
export function previewAmountGross(line: AmountCreditLine, net: number): number {
  if (net >= Number(line.remainingNet)) return Number(line.remainingGross)
  const tax = Math.min(roundCents((net * line.taxRate) / 100), Number(line.remainingTax))
  return roundCents(net + tax)
}

/** Expected gross of one row; null when the row is empty or invalid. */
export function previewRowGross(line: AmountCreditLine): number | null {
  if (validateAmountRow(line)) return null
  if (line.quantity.trim()) return previewLineGross(line.quantity, line)
  const net = resolveNetAmount(line.value)
  return net === null ? null : previewAmountGross(line, net)
}

/** API lines for every row with a valid net reduction. */
export function toAmountApiLines(lines: readonly AmountCreditLine[]): Array<{ originalItemId: string; netAmount: string }> {
  return lines.flatMap((line) => {
    const net = line.quantity.trim() || validateAmountRow(line) ? null : resolveNetAmount(line.value)
    return net === null ? [] : [{ originalItemId: line.originalItemId, netAmount: net.toFixed(2) }]
  })
}

/** API lines for every row with a valid returned quantity. */
export function toQuantityApiLines(lines: readonly AmountCreditLine[]): Array<{ originalItemId: string; quantity: string }> {
  return lines.flatMap((line) => {
    const quantity = toApiDecimalString(line.quantity)
    if (parseCreditQuantity(quantity) === null || validateAmountRow(line)) return []
    return [{ originalItemId: line.originalItemId, quantity }]
  })
}

/** Expected gross of all rows; empty and invalid rows count as 0. */
export function sumAmountPreview(lines: readonly AmountCreditLine[]): number {
  return lines.reduce((sum, line) => sum + (previewRowGross(line) ?? 0), 0)
}

/** Net amount of an amount-only credit line, read from its snapshot; undefined for quantity credits. */
export function readCreditAmountNet(snapshot: unknown): string | undefined {
  if (typeof snapshot !== 'object' || snapshot === null) return undefined
  const value = (snapshot as Record<string, unknown>).credit_amount_net
  return typeof value === 'string' && value ? value : undefined
}
