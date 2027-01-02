import { parseEuroToCents } from '@/lib/euro-input'
import { roundMoney } from '@/lib/money'

export const TRANSFER_REFERENCE_MAX_LENGTH = 140

export type TransferFormValues = { date: string; amount: string; reference: string }
export type TransferBlocker = 'date' | 'amount' | 'amountFormat' | 'amountTooHigh' | 'reference'

/** The API takes at most 8 digits before the decimal point. */
const MAX_AMOUNT_CENTS = 9_999_999_999
const EURO_SIGN = /^€|€$/g

/** Cents of a typed amount ("1.200,00", "€ 100", "60.5"), or null when the format is not recognised. */
export function readAmountCents(input: string): number | null {
  const cents = parseEuroToCents(input.trim().replace(EURO_SIGN, ''))
  return cents === null || cents > MAX_AMOUNT_CENTS ? null : cents
}

/** Amount as the API string (`1200.00` from `1.200`), or null when it is not a positive money value. */
export function parseTransferAmount(input: string): string | null {
  const cents = readAmountCents(input)
  return cents ? (cents / 100).toFixed(2) : null
}

/** Prefill of the amount field: the open rest with a decimal comma, empty when it is unknown. */
export function transferAmountPrefill(outstanding: number | undefined): string {
  return outstanding === undefined ? '' : outstanding.toFixed(2).replace('.', ',')
}

/**
 * How much a transfer may bring in: the open rest plus what is written off as bad debt (AUT-4237). Prefilled with
 * the open rest, or with the written-off part once nothing else is open.
 */
export function transferRange(outstanding: number | undefined, badDebtOpen: number) {
  if (outstanding === undefined) return { limit: undefined, prefill: undefined }
  const limit = roundMoney(outstanding + badDebtOpen)
  return { limit, prefill: outstanding > 0 ? outstanding : badDebtOpen }
}

/** Why the typed amount cannot be booked: missing, unreadable or above the open rest. */
export function amountBlocker(input: string, outstanding: number | undefined): TransferBlocker | null {
  if (!input.trim()) return 'amount'
  const cents = readAmountCents(input)
  if (cents === null) return 'amountFormat'
  if (cents === 0) return 'amount'
  return outstanding !== undefined && cents / 100 > outstanding ? 'amountTooHigh' : null
}

/** First field that blocks the submit; null when the transfer may be recorded. */
export function transferBlocker(
  values: TransferFormValues,
  today: string,
  outstanding: number | undefined,
): TransferBlocker | null {
  if (!values.date || values.date > today) return 'date'
  const amount = amountBlocker(values.amount, outstanding)
  if (amount) return amount
  const reference = values.reference.trim()
  return reference.length === 0 || reference.length > TRANSFER_REFERENCE_MAX_LENGTH ? 'reference' : null
}
