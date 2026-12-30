import type { CustomerTransferCandidate } from '@/api/useCustomerTransfer'
import { roundCents } from '@/lib/money'
import {
  amountBlocker,
  readAmountCents,
  TRANSFER_REFERENCE_MAX_LENGTH,
  transferAmountPrefill,
} from './transfer-payment-form'

/** Typed share per invoice id; a missing or empty one books nothing on that invoice. */
export type TransferShares = Record<string, string>

const openCents = (candidate: CustomerTransferCandidate) => roundCents(Number(candidate.outstanding))

const totalOpenCents = (candidates: CustomerTransferCandidate[]) =>
  candidates.reduce((sum, candidate) => sum + openCents(candidate), 0)

/** AUT-4208: the amount fills the invoices in the given order (oldest due first). */
export function allocateOldestFirst(amount: string, candidates: CustomerTransferCandidate[]): TransferShares {
  let rest = readAmountCents(amount) ?? 0
  const shares: TransferShares = {}
  for (const candidate of candidates) {
    const take = Math.min(rest, openCents(candidate))
    if (take <= 0) break
    shares[candidate.invoiceId] = transferAmountPrefill(take / 100)
    rest -= take
  }
  return shares
}

/** Cents of one share: 0 when empty, null when unreadable. */
const shareCents = (share: string | undefined) => (share?.trim() ? readAmountCents(share) : 0)

export function distributedAmount(shares: TransferShares, candidates: CustomerTransferCandidate[]): number {
  return candidates.reduce((sum, candidate) => sum + (shareCents(shares[candidate.invoiceId]) ?? 0), 0) / 100
}

export type CustomerTransferValues = { date: string; amount: string; reference: string; shares: TransferShares }
export type CustomerTransferBlocker =
  | 'date'
  | 'amount'
  | 'amountFormat'
  | 'amountAboveOpen'
  | 'shareFormat'
  | 'shareTooHigh'
  | 'sum'
  | 'reference'

function sharesBlocker(
  values: CustomerTransferValues,
  candidates: CustomerTransferCandidate[],
): CustomerTransferBlocker | null {
  let sum = 0
  for (const candidate of candidates) {
    const cents = shareCents(values.shares[candidate.invoiceId])
    if (cents === null) return 'shareFormat'
    if (cents > openCents(candidate)) return 'shareTooHigh'
    sum += cents
  }
  return sum === readAmountCents(values.amount) ? null : 'sum'
}

function totalBlocker(amount: string, candidates: CustomerTransferCandidate[]): CustomerTransferBlocker | null {
  const blocker = amountBlocker(amount, totalOpenCents(candidates) / 100)
  if (blocker === 'amountTooHigh') return 'amountAboveOpen'
  return blocker as 'amount' | 'amountFormat' | null
}

/** First thing that blocks the submit; null when the transfer may be recorded. */
export function customerTransferBlocker(
  values: CustomerTransferValues,
  today: string,
  candidates: CustomerTransferCandidate[],
): CustomerTransferBlocker | null {
  if (!values.date || values.date > today) return 'date'
  const amount = totalBlocker(values.amount, candidates) ?? sharesBlocker(values, candidates)
  if (amount) return amount
  const reference = values.reference.trim()
  return reference.length === 0 || reference.length > TRANSFER_REFERENCE_MAX_LENGTH ? 'reference' : null
}

/** The shares as the API takes them; invoices without money are left out. */
export function toAllocations(shares: TransferShares, candidates: CustomerTransferCandidate[]) {
  return candidates.flatMap((candidate) => {
    const cents = shareCents(shares[candidate.invoiceId])
    return cents ? [{ invoiceId: candidate.invoiceId, amount: (cents / 100).toFixed(2) }] : []
  })
}
