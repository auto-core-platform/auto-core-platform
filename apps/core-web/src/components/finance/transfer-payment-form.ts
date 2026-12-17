import { toApiDecimalString } from '@/lib/decimal-input'

export const TRANSFER_REFERENCE_MAX_LENGTH = 140

export type TransferFormValues = { date: string; amount: string; reference: string }
export type TransferBlocker = 'date' | 'amount' | 'reference'

const AMOUNT_PATTERN = /^\d{1,8}(\.\d{1,2})?$/

/** Amount as the API string (`60.00` from `60,5`), or null when it is not a positive money value. */
export function parseTransferAmount(input: string): string | null {
  const dotted = toApiDecimalString(input)
  if (!AMOUNT_PATTERN.test(dotted) || Number(dotted) <= 0) return null
  return Number(dotted).toFixed(2)
}

/** First field that blocks the submit; null when the transfer may be recorded. */
export function transferBlocker(
  values: TransferFormValues,
  today: string,
  outstanding: number | undefined,
): TransferBlocker | null {
  if (!values.date || values.date > today) return 'date'
  const amount = parseTransferAmount(values.amount)
  if (amount === null || (outstanding !== undefined && Number(amount) > outstanding)) return 'amount'
  const reference = values.reference.trim()
  return reference.length === 0 || reference.length > TRANSFER_REFERENCE_MAX_LENGTH ? 'reference' : null
}
