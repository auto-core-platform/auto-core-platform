import type { DiscountType } from '@/api/types'
import { parseDiscountValue } from '@/lib/discount'
import type { DraftDiscount } from '@/lib/invoice-discount'
import { computeMoneyTotals, roundedLineNet, type MoneyLineInput } from '@/lib/money'

export interface DraftMoneyLine {
  tempId?: string
  quantity: number
  unit_price: number
  tax_rate: number
  gross_unit_price?: number | null
  line_discount_type?: DiscountType | null
  line_discount_value?: number | string | null
  core_value_net?: number | null
}

/** A draft line for the money calculation; one with unreadable input counts as 0 until it is fixed. */
function toMoneyLine(line: DraftMoneyLine, index: number): MoneyLineInput {
  return {
    id: line.tempId ?? String(index),
    quantity: line.quantity || 0,
    unitPrice: line.unit_price || 0,
    grossUnitPrice: line.gross_unit_price,
    taxRate: line.tax_rate,
    coreValueNet: line.core_value_net,
    discountType: line.line_discount_type,
    discountValue: parseDiscountValue(line.line_discount_value),
  }
}

/** Net of one draft line after its own discount, in whole cents as the server saves it. */
export function draftLineNet(line: DraftMoneyLine): number {
  return roundedLineNet(toMoneyLine(line, 0))
}

/** Totals of a draft as the server saves them, the discount on the whole invoice included. */
export function draftMoneyTotals(lines: readonly DraftMoneyLine[], discount?: DraftDiscount | null) {
  return computeMoneyTotals(lines.map(toMoneyLine), discount ? { type: discount.type, value: parseDiscountValue(discount.value) } : undefined)
}
