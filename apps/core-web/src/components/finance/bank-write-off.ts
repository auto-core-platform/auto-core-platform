import type { BankCandidate, BankSuggestion } from '@/api/useBankReconciliation'
import type { ConfirmTarget } from '@/pages/finance/useBankManualMatch'

export type WriteOffReason = 'SKONTO' | 'SMALL_AMOUNT'

/** The one invoice of a confirmation whose small rest may be written off with it. */
export type WriteOffOffer = {
  invoiceId: string
  invoiceNumber: string
  rest: string
  reasons: WriteOffReason[]
}

type Limits = { smallAmount: string; skontoAmount: string }

type Source = {
  suggestions: readonly BankSuggestion[]
  pick: BankCandidate | null
  /** Transfer money that is still unallocated. */
  available: string
}

type Rest = { invoiceId: string; invoiceNumber: string; restCents: number; limits?: Limits }

const cents = (value: string) => Math.round(Number(value) * 100)

function allowedReasons(restCents: number, limits: Limits): WriteOffReason[] {
  const limitByReason = [
    ['SKONTO', limits.skontoAmount],
    ['SMALL_AMOUNT', limits.smallAmount],
  ] as const
  return limitByReason.filter(([, limit]) => restCents <= cents(limit)).map(([reason]) => reason)
}

/** A click on one suggestion lets the API allocate the maximum; the suggestion already says what stays. */
function singleSuggestionRests(invoiceId: string, { suggestions }: Source) {
  const suggestion = suggestions.find((s) => s.invoiceId === invoiceId)
  if (!suggestion) return null
  return {
    transferRestCents: cents(suggestion.unallocatedTransferAmount),
    rests: [
      {
        invoiceId,
        invoiceNumber: suggestion.invoiceNumber,
        restCents: cents(suggestion.remainingInvoiceAmount),
        limits: suggestion.writeOffLimits,
      },
    ],
  }
}

function statedAmountRests(parts: { invoiceId: string; amount: string }[], source: Source) {
  const rests: Rest[] = []
  let transferRestCents = cents(source.available)
  for (const part of parts) {
    const invoice =
      source.pick?.invoiceId === part.invoiceId
        ? source.pick
        : source.suggestions.find((s) => s.invoiceId === part.invoiceId)
    if (!invoice) return null
    transferRestCents -= cents(part.amount)
    rests.push({
      invoiceId: part.invoiceId,
      invoiceNumber: invoice.invoiceNumber,
      restCents: cents(invoice.outstandingAmount) - cents(part.amount),
      limits: invoice.writeOffLimits,
    })
  }
  return { transferRestCents, rests }
}

function restsOf(target: ConfirmTarget, source: Source) {
  if (target.allocations) return statedAmountRests(target.allocations, source)
  if (target.amount === null) return singleSuggestionRests(target.invoiceId, source)
  return statedAmountRests([{ invoiceId: target.invoiceId, amount: target.amount }], source)
}

/**
 * Null unless the transfer is used up, exactly one invoice keeps a rest and a limit allows writing it off.
 */
export function writeOffOffer(target: ConfirmTarget | null, source: Source): WriteOffOffer | null {
  const planned = target ? restsOf(target, source) : null
  if (!planned || planned.transferRestCents !== 0) return null
  const open = planned.rests.filter((rest) => rest.restCents > 0)
  if (open.length !== 1 || !open[0].limits) return null
  const { invoiceId, invoiceNumber, restCents, limits } = open[0]
  const reasons = allowedReasons(restCents, limits)
  if (reasons.length === 0) return null
  return { invoiceId, invoiceNumber, rest: (restCents / 100).toFixed(2), reasons }
}
