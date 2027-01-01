import type { DifferenceChoice } from '@/api/usePurchaseInvoices'
import type { components } from '@/api/generated/openapi'
import type { UnbilledReceiptItem } from '@/api/types'
import type { BillLine } from './types'

/** AUT-4594: one order line whose bill says more, or a higher price, than the order and the deliveries. */
export type BillDifference = components['schemas']['PurchaseInvoiceDifferenceDto']

export type ShortageAnswer = 'GOODS_FOLLOW' | 'COMPLAINT' | 'WRONG_BILL'
export type PriceAnswer = 'ACCEPTED' | 'COMPLAINT' | 'WRONG_BILL'
export type DifferenceAnswer = { shortage?: ShortageAnswer; price?: PriceAnswer }
export type DifferenceAnswers = Readonly<Record<string, DifferenceAnswer>>

/** Billed quantity not delivered yet, per bill line: the delivered quantity goes to the lines in their order. */
export function missingByLine(lines: BillLine[], unbilledItems: UnbilledReceiptItem[]): Map<string, number> {
  const available = new Map(unbilledItems.map((item) => [item.purchaseOrderItemId, item.quantityPending]))
  const missing = new Map<string, number>()
  for (const line of lines) {
    const itemId = line.purchaseOrderItemId
    const left = itemId ? available.get(itemId) : undefined
    if (!itemId || left === undefined) continue
    const covered = Math.min(left, Math.max(line.quantity, 0))
    available.set(itemId, left - covered)
    // Quantities have three decimals: the rest of a subtraction must not show a phantom shortage.
    const open = Math.round((line.quantity - covered) * 1000) / 1000
    if (open > 0) missing.set(line.tempId, open)
  }
  return missing
}

/** Under which an answer is kept: the order line, or the car the line bills (AUT-4881). */
export const differenceKey = (difference: BillDifference) =>
  difference.purchaseOrderItemId ?? difference.vehiclePurchaseId ?? ''

/** The choice names what the difference names. */
const differenceTarget = (difference: BillDifference): DifferenceChoice =>
  difference.vehiclePurchaseId
    ? { vehiclePurchaseId: difference.vehiclePurchaseId }
    : { purchaseOrderItemId: difference.purchaseOrderItemId ?? undefined }

const hasShortage = (difference: BillDifference) => Number(difference.shortageQuantity) > 0
/** Goods only ever above the order price, a car also below its purchase price. */
const hasPriceDifference = (difference: BillDifference) => Number(difference.priceExcess) !== 0

export function hasAnyShortage(differences: BillDifference[]): boolean {
  return differences.some(hasShortage)
}

/** One wrong answer makes the whole bill wrong: it goes back to the supplier instead of being posted. */
export function isWrongBill(differences: BillDifference[], answers: DifferenceAnswers): boolean {
  return differences.some((difference) => {
    const answer = answers[differenceKey(difference)]
    return answer?.shortage === 'WRONG_BILL' || answer?.price === 'WRONG_BILL'
  })
}

export function allAnswered(differences: BillDifference[], answers: DifferenceAnswers): boolean {
  return differences.every((difference) => {
    const answer = answers[differenceKey(difference)]
    if (hasShortage(difference) && !answer?.shortage) return false
    return !hasPriceDifference(difference) || Boolean(answer?.price)
  })
}

export function toDifferenceChoices(differences: BillDifference[], answers: DifferenceAnswers): DifferenceChoice[] {
  return differences.map((difference) => {
    const answer = answers[differenceKey(difference)]
    const shortage = answer?.shortage
    const price = answer?.price
    return {
      ...differenceTarget(difference),
      ...(shortage && shortage !== 'WRONG_BILL' ? { shortageChoice: shortage } : {}),
      ...(price && price !== 'WRONG_BILL' ? { priceChoice: price } : {}),
    }
  })
}

export type DecisionBlock = 'choose' | 'reason' | null

/** Why the confirm button is disabled: a wrong bill needs its reason, any other bill every answer. */
export function decisionBlock(differences: BillDifference[], answers: DifferenceAnswers, reason: string): DecisionBlock {
  if (isWrongBill(differences, answers)) return reason.trim() ? null : 'reason'
  return allAnswered(differences, answers) ? null : 'choose'
}

/** Lines of one order that arrived and are not billed; awaited lines (AUT-4594) do not count. */
export function deliveredUnbilledCount(
  items: ReadonlyArray<{ purchaseOrderNumber: string; quantityPending: number }>,
  orderNumber: string | undefined,
): number {
  return items.filter((item) => item.purchaseOrderNumber === orderNumber && item.quantityPending > 0).length
}
