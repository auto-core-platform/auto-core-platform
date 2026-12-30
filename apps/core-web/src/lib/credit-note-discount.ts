import type { components } from '@/api/generated/openapi'
import { parseDecimalInput } from '@/lib/decimal-input'
import { roundMoney } from '@/lib/money'

export type DiscountUnit = components['schemas']['DistributeCreditDiscountDto']['unit']
export type DiscountProposal = components['schemas']['CreditDiscountDistributionResponseDto']
export type DiscountRequest = { unit: DiscountUnit; value: string }

export type DiscountInputError = 'creditNotes.validation.invalidAmount' | 'creditNotes.validation.invalidPercent'

/** The request for a typed total discount, or why the text cannot be used. Null for an empty field. */
export function readDiscountInput(
  text: string,
  unit: DiscountUnit,
): { request: DiscountRequest } | { error: DiscountInputError } | null {
  if (!text.trim()) return null
  const parsed = parseDecimalInput(text)
  const value = parsed === null ? '0.00' : roundMoney(parsed).toFixed(2)
  if (Number(value) <= 0) return { error: 'creditNotes.validation.invalidAmount' }
  if (unit === 'PERCENT' && Number(value) > 100) return { error: 'creditNotes.validation.invalidPercent' }
  return { request: { unit, value } }
}

/** API decimal as it is typed in the UI language. */
export function toInputDecimal(value: string, language: string): string {
  return language.startsWith('de') ? value.replace('.', ',') : value
}

/** The distributed discount expressed in another unit, so switching the unit converts instead of clearing. */
export function discountInUnit(proposal: DiscountProposal, unit: DiscountUnit): string {
  if (unit === 'GROSS') return proposal.discountGross
  if (unit === 'NET') return proposal.discountNet
  return roundMoney((Number(proposal.discountNet) / Number(proposal.eligibleNet)) * 100).toFixed(2)
}
