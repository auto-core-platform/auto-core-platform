import { parseTransferAmount, TRANSFER_REFERENCE_MAX_LENGTH } from './transfer-payment-form'

export type CreditBlocker = 'date' | 'amount' | 'reference' | 'target'

type CreditValues = { date: string; amount: string; reference?: string; targetId?: string }

/** First field that blocks a payout (reference required) or an offset (target required); null when it may be booked. */
export function creditBlocker(
  kind: 'payout' | 'offset',
  values: CreditValues,
  today: string,
  limit: number,
): CreditBlocker | null {
  if (!values.date || values.date > today) return 'date'
  if (kind === 'offset' && !values.targetId) return 'target'
  const amount = parseTransferAmount(values.amount)
  if (amount === null || Number(amount) > limit) return 'amount'
  if (kind === 'offset') return null
  const reference = (values.reference ?? '').trim()
  return reference.length === 0 || reference.length > TRANSFER_REFERENCE_MAX_LENGTH ? 'reference' : null
}

/** Amount to prefill: the credit, or the open rest of the chosen invoice when that is smaller (2 decimals). */
export function suggestedCreditAmount(credit: number, targetOutstanding: number | undefined): string {
  const value = targetOutstanding === undefined ? credit : Math.min(credit, targetOutstanding)
  return value.toFixed(2)
}
