import { parseDecimalInput, toApiDecimalString } from '@/lib/decimal-input'
import { formatCurrency } from '@/lib/utils'

export type AmountCreditUnit = 'EUR' | 'PERCENT'

export type AmountCreditLine = {
  originalItemId: string
  description: string
  taxRate: number
  remainingNet: string
  remainingTax: string
  remainingGross: string
  value: string
}

export type AmountValidation =
  | { key: 'creditNotes.validation.invalidAmount' }
  | { key: 'creditNotes.validation.invalidPercent' }
  | { key: 'creditNotes.validation.exceedsRemainingAmount'; params: { remaining: string } }

const roundCents = (value: number) => Math.round(value * 100) / 100

/** Net amount in euros a typed value stands for: the amount itself, or the percentage of the remaining net. Null when unusable. */
export function resolveNetAmount(value: string, unit: AmountCreditUnit, remainingNet: string): number | null {
  const parsed = parseDecimalInput(value)
  if (parsed === null || parsed <= 0) return null
  return unit === 'PERCENT' ? roundCents((Number(remainingNet) * parsed) / 100) : roundCents(parsed)
}

export function validateNetAmount(
  line: Pick<AmountCreditLine, 'value' | 'remainingNet'>,
  unit: AmountCreditUnit,
): AmountValidation | null {
  const parsed = parseDecimalInput(line.value)
  if (parsed === null || parsed <= 0) return { key: 'creditNotes.validation.invalidAmount' }
  if (unit === 'PERCENT' && parsed > 100) return { key: 'creditNotes.validation.invalidPercent' }
  const net = resolveNetAmount(line.value, unit, line.remainingNet)
  if (net === null || net <= 0) return { key: 'creditNotes.validation.invalidAmount' }
  if (net > Number(line.remainingNet)) {
    return {
      key: 'creditNotes.validation.exceedsRemainingAmount',
      params: { remaining: formatCurrency(Number(line.remainingNet)) },
    }
  }
  return null
}

/** Expected gross of crediting `net` on a line: VAT at the line rate, exact remaining gross when everything left is credited. */
export function previewAmountGross(line: AmountCreditLine, net: number): number {
  if (net >= Number(line.remainingNet)) return Number(line.remainingGross)
  const tax = Math.min(roundCents((net * line.taxRate) / 100), Number(line.remainingTax))
  return roundCents(net + tax)
}

/** API lines for every line with typed input; invalid lines are left out and counted by `validateNetAmount`. */
export function toAmountApiLines(
  lines: readonly AmountCreditLine[],
  unit: AmountCreditUnit,
): Array<{ originalItemId: string; netAmount: string }> {
  return lines.flatMap((line) => {
    if (!line.value.trim() || validateNetAmount(line, unit)) return []
    const net = resolveNetAmount(line.value, unit, line.remainingNet)
    return net === null ? [] : [{ originalItemId: line.originalItemId, netAmount: toApiDecimalString(net.toFixed(2)) }]
  })
}

/** Expected gross of all typed amount lines; invalid lines count as 0. */
export function sumAmountPreview(lines: readonly AmountCreditLine[], unit: AmountCreditUnit): number {
  return lines.reduce((sum, line) => {
    if (!line.value.trim() || validateNetAmount(line, unit)) return sum
    const net = resolveNetAmount(line.value, unit, line.remainingNet)
    return net === null ? sum : sum + previewAmountGross(line, net)
  }, 0)
}

/** Net amount of an amount-only credit line, read from its snapshot; undefined for quantity credits. */
export function readCreditAmountNet(snapshot: unknown): string | undefined {
  if (typeof snapshot !== 'object' || snapshot === null) return undefined
  const value = (snapshot as Record<string, unknown>).credit_amount_net
  return typeof value === 'string' && value ? value : undefined
}
