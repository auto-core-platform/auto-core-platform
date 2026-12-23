import { formatNumber } from '@/lib/format'
import { toApiDecimalString } from '@/lib/decimal-input'
import { resolveNetAmount, validateNetAmount, type AmountValidation } from '@/lib/credit-note-net-amount'
import { validateCreditQuantity, type CreditQuantityValidation } from '@/lib/credit-note-quantity'

export type DraftLineState = {
  originalItemId: string
  quantity: string
  /** Set on amount credits (price reduction): the typed net amount; the line has no quantity to edit. */
  netAmount?: string
}

export type DraftLineRemaining = { remainingQuantity: string; remainingNet: string }

export type DraftLineError = CreditQuantityValidation | AmountValidation

/** Editable net amount value: decimal comma in de-AT, two decimals, no grouping. */
export function formatAmountInput(value: string): string {
  return formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })
}

export function validateDraftLine(line: DraftLineState, remaining?: DraftLineRemaining): DraftLineError | null {
  if (line.netAmount === undefined) return validateCreditQuantity(line.quantity, remaining?.remainingQuantity)
  return validateNetAmount({ value: line.netAmount, remainingNet: remaining?.remainingNet ?? 'Infinity' }, 'EUR')
}

export function toApiDraftLine(line: DraftLineState) {
  if (line.netAmount === undefined) {
    return { originalItemId: line.originalItemId, quantity: toApiDecimalString(line.quantity) }
  }
  const net = resolveNetAmount(line.netAmount, 'EUR', '0')
  return {
    originalItemId: line.originalItemId,
    netAmount: net === null ? toApiDecimalString(line.netAmount) : net.toFixed(2),
  }
}

const isAmountDraft = (lines: readonly DraftLineState[]) => lines.some((line) => line.netAmount !== undefined)

/** A new empty line of the draft's kind (price reduction or quantity). */
export function newDraftLine(lines: readonly DraftLineState[], originalItemId: string): DraftLineState {
  return { originalItemId, quantity: '', ...(isAmountDraft(lines) ? { netAmount: '' } : {}) }
}

/** Invoice lines that can still be added: not in the draft yet and with something left to credit. */
export function addableDraftLines<T extends { id: string }>(
  lines: readonly DraftLineState[],
  invoiceItems: readonly T[],
  remainingByItemId: ReadonlyMap<string, DraftLineRemaining>,
): T[] {
  const used = new Set(lines.map((line) => line.originalItemId))
  const amountOnly = isAmountDraft(lines)
  return invoiceItems.filter((item) => {
    const remaining = remainingByItemId.get(item.id)
    if (used.has(item.id) || !remaining || !(Number(remaining.remainingQuantity) > 0)) return false
    // The API refuses a line without remaining net; a price reduction is also not possible on a negative line.
    const net = Number(remaining.remainingNet)
    return amountOnly ? net > 0 : net !== 0
  })
}
