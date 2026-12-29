import { parseEuroToCents } from '@/lib/euro-input'
import { centsToEuroInput } from './loaner-return-cost'

/** The rate the form starts from: the vehicle's for a new booking, the agreed one for a reserved booking. */
export type LoanerRateBase = { cents: number | null; reason: string }

export type LoanerRatePayload = { dailyRateCents?: number; dailyRateReason?: string }

export type LoanerRateProblem = 'badRate' | 'noRateReason'

export type LoanerRateState = {
  text: string
  reason: string
  free: boolean
  problem: LoanerRateProblem | null
  payload: LoanerRatePayload
}

function rateProblem(
  base: LoanerRateBase,
  text: string,
  cents: number | null,
  reason: string,
): LoanerRateProblem | null {
  if (cents == null) return text.trim() !== '' || base.cents != null ? 'badRate' : null
  // A loan that is already free (rate of the vehicle) stays savable without a reason, as the API allows.
  const needsReason = cents === 0 && !reason && (base.cents !== 0 || base.reason !== '')
  return needsReason ? 'noRateReason' : null
}

function ratePayload(base: LoanerRateBase, cents: number | null, reason: string): LoanerRatePayload {
  if (cents == null) return {}
  const changed = cents !== base.cents
  const sendReason = cents === 0 && reason !== '' && (changed || reason !== base.reason)
  return {
    ...(changed ? { dailyRateCents: cents } : {}),
    ...(sendReason ? { dailyRateReason: reason } : {}),
  }
}

/** `typed` / `typedReason` are null until the user changes the field; only changes are sent (AUT-3994). */
export function resolveLoanerRateState(
  base: LoanerRateBase,
  typed: string | null,
  typedReason: string | null,
): LoanerRateState {
  const text = typed ?? (base.cents == null ? '' : centsToEuroInput(base.cents))
  const reason = typedReason ?? base.reason
  const cents = text.trim() ? parseEuroToCents(text) : null
  return {
    text,
    reason,
    free: cents === 0,
    problem: rateProblem(base, text, cents, reason.trim()),
    payload: ratePayload(base, cents, reason.trim()),
  }
}
