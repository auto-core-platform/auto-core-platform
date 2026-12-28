import { roundMoney } from '@/lib/money'
import { parseDecimalInput } from '@/lib/decimal-input'

export type DiscountMode = 'PERCENTAGE' | 'FLAT_AMOUNT'

/** What one line's discount edit writes; the other kind is cleared so the server never gets both. */
export type LineDiscountPatch = { lineDiscountPercent?: number; lineDiscountAmount?: number }

/** 0 or the value; anything negative, unreadable or with more than two decimals is null. */
export function parseDiscount(text: string): number | null {
  if (!text.trim()) return 0
  const value = parseDecimalInput(text)
  return value !== null && value >= 0 && roundMoney(value) === value ? value : null
}

/** Percent above 100 or a EUR amount above the line is refused. */
export function isDiscountAllowed(mode: DiscountMode, value: number, lineAmount: number): boolean {
  return value <= (mode === 'PERCENTAGE' ? 100 : roundMoney(lineAmount))
}

export function discountPatch(mode: DiscountMode, value: number): LineDiscountPatch {
  return mode === 'FLAT_AMOUNT' && value > 0
    ? { lineDiscountAmount: value, lineDiscountPercent: undefined }
    : { lineDiscountPercent: mode === 'PERCENTAGE' ? value : 0, lineDiscountAmount: undefined }
}
