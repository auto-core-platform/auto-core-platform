import type { DiscountType } from '@/api/types'
import { roundMoney } from '@/lib/money'

/** A discount as typed on an invoice draft: '' while the field is empty, NaN while its text cannot be read. */
export interface DraftDiscount {
  type: DiscountType
  value: number | string | null
}

type DiscountError = 'unreadable' | 'negative' | 'deduction' | 'percent' | 'amount'

/** Why a typed discount is refused; `base` is the amount it is taken from. */
export function discountError(
  type: DiscountType | null | undefined,
  value: DraftDiscount['value'] | undefined,
  base: number,
): DiscountError | null {
  if (!type || value === null || value === undefined || value === '') return null
  const amount = Number(value)
  if (!Number.isFinite(amount)) return 'unreadable'
  if (amount < 0) return 'negative'
  // AUT-4378: a deduction line is below zero by itself; it takes no discount.
  if (amount > 0 && base < 0) return 'deduction'
  if (type === 'PERCENTAGE') return amount > 100 ? 'percent' : null
  return amount > Math.max(0, roundMoney(base)) ? 'amount' : null
}

/** What a save sends: nothing for unreadable text, "none" for an empty or zero field. */
export function discountToSend(type: DiscountType | null | undefined, value: DraftDiscount['value'] | undefined) {
  if (typeof value === 'number' && Number.isNaN(value)) return null
  const amount = Number(value ?? 0)
  return type && amount !== 0 ? { type, value: amount } : { type: null, value: null }
}
