import type { BankCollectiveOptions, BankCollectiveRequest } from '@/api/useBankCollective'
import { amountToText, readAmount } from '@/lib/amount-input'

/** Largest rest that may be written off with a reason, in cents (as in the API). */
const REST_LIMIT_CENTS = 5

export type CollectiveBillDraft = { selected: boolean; discount: string; amount: string }

export type CollectiveDraft = {
  bills: Record<string, CollectiveBillDraft>
  credits: Record<string, boolean>
  restReason: string
  skontoNote: string
  /** Why bills marked "do not pay" are booked as paid (AUT-4911). */
  holdNote: string
}

export type CollectiveProblem =
  | 'noBills'
  | 'invalid'
  | 'onePartial'
  | 'notAllowed'
  | 'mismatch'
  | 'reason'
  | 'note'
  | 'holdNote'

export type CollectiveSummary = {
  billCents: number
  discountCents: number
  creditCents: number
  /** Debit less the net of bills and credits. */
  differenceCents: number
  needsReason: boolean
  needsNote: boolean
  needsHoldNote: boolean
  problem: CollectiveProblem | null
}

export const toCents = (value: string) => Math.round(Number(value) * 100)
const fromCents = (cents: number) => (cents / 100).toFixed(2)

/** Typed money in cents: 0 when empty, null when unreadable or negative. */
function typedCents(text: string): number | null {
  const value = readAmount(text)
  if (value === null) return 0
  return value === undefined || value < 0 ? null : Math.round(value * 100)
}

export function billDraftOf(
  bill: BankCollectiveOptions['bills'][number],
  draft: CollectiveDraft,
): CollectiveBillDraft {
  return (
    draft.bills[bill.invoiceId] ?? {
      selected: bill.preselected,
      discount: toCents(bill.discount) > 0 ? amountToText(bill.discount) : '',
      amount: '',
    }
  )
}

export const isCreditSelected = (
  credit: BankCollectiveOptions['credits'][number],
  draft: CollectiveDraft,
) => draft.credits[credit.creditNoteId] ?? credit.preselected

type Line = {
  bill: BankCollectiveOptions['bills'][number]
  discount: number
  pay: number
  valid: boolean
}

function toLine(bill: BankCollectiveOptions['bills'][number], entry: CollectiveBillDraft): Line {
  const open = toCents(bill.openAmount)
  const discount = typedCents(entry.discount)
  const off = discount ?? 0
  // An empty part amount pays what is left after the discount; unreadable text pays nothing and is invalid.
  const pay = entry.amount.trim() ? (typedCents(entry.amount) ?? 0) : open - off
  const valid = discount !== null && pay > 0 && pay + off <= open
  return { bill, discount: off, pay, valid }
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

function problemOf(input: {
  lines: Line[]
  differenceCents: number
  notAllowed: boolean
  missingReason: boolean
  missingNote: boolean
  missingHoldNote: boolean
}): CollectiveProblem | null {
  const { lines, differenceCents } = input
  if (!lines.length) return 'noBills'
  if (lines.some((line) => !line.valid)) return 'invalid'
  const partial = lines.filter((line) => line.pay + line.discount < toCents(line.bill.openAmount))
  if (partial.length > 1) return 'onePartial'
  if (input.notAllowed) return 'notAllowed'
  if (Math.abs(differenceCents) > REST_LIMIT_CENTS) return 'mismatch'
  if (input.missingReason) return 'reason'
  if (input.missingNote) return 'note'
  return input.missingHoldNote ? 'holdNote' : null
}

export function summarizeCollective(
  options: BankCollectiveOptions,
  draft: CollectiveDraft,
  debit: string,
): CollectiveSummary {
  const lines = options.bills
    .map((bill) => ({ bill, entry: billDraftOf(bill, draft) }))
    .filter(({ entry }) => entry.selected)
    .map(({ bill, entry }) => toLine(bill, entry))
  const billCents = sum(lines.map((line) => line.pay + line.discount))
  const discountCents = sum(lines.map((line) => line.discount))
  const creditCents = sum(
    options.credits
      .filter((credit) => isCreditSelected(credit, draft))
      .map((credit) => toCents(credit.remainingAmount)),
  )
  const differenceCents = toCents(debit) - (billCents - discountCents - creditCents)
  // More than the terms give (one cent of rounding slack) is a deviation the API checks again.
  const needsNote = lines.some((line) => line.discount > toCents(line.bill.discount) + 1)
  const needsHoldNote = lines.some(({ bill, pay, discount }) => bill.hold && pay + discount > toCents(bill.hold.payable_amount))
  const needsReason = differenceCents !== 0 && Math.abs(differenceCents) <= REST_LIMIT_CENTS
  return {
    billCents,
    discountCents,
    creditCents,
    differenceCents,
    needsReason,
    needsNote,
    needsHoldNote,
    problem: problemOf({
      lines,
      differenceCents,
      notAllowed: needsNote && !options.canOverrideSkonto,
      missingReason: needsReason && !draft.restReason.trim(),
      missingNote: needsNote && !draft.skontoNote.trim(),
      missingHoldNote: needsHoldNote && !draft.holdNote.trim(),
    }),
  }
}

/** Only for a summary without a problem. */
export function collectiveRequest(
  options: BankCollectiveOptions,
  draft: CollectiveDraft,
  expectedVersion: number,
  summary: CollectiveSummary,
): BankCollectiveRequest {
  return {
    expectedVersion,
    vendorId: options.vendorId!,
    bills: options.bills
      .map((bill) => ({ bill, entry: billDraftOf(bill, draft) }))
      .filter(({ entry }) => entry.selected)
      .map(({ bill, entry }) => {
        const discount = typedCents(entry.discount) ?? 0
        return {
          invoiceId: bill.invoiceId,
          openAmount: bill.openAmount,
          ...(discount > 0 ? { discount: fromCents(discount) } : {}),
          ...(entry.amount.trim() ? { amount: fromCents(typedCents(entry.amount) ?? 0) } : {}),
        }
      }),
    credits: options.credits
      .filter((credit) => isCreditSelected(credit, draft))
      .map((credit) => ({ creditNoteId: credit.creditNoteId, remainingAmount: credit.remainingAmount })),
    ...(summary.needsReason ? { restReason: draft.restReason.trim() } : {}),
    ...(summary.needsNote ? { skontoNote: draft.skontoNote.trim() } : {}),
    ...(summary.needsHoldNote ? { holdNote: draft.holdNote.trim() } : {}),
  }
}
