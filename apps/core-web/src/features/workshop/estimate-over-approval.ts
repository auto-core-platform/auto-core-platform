import type { WorkshopEstimate } from '@/api/workshop-estimates'

type EstimateTotals = Pick<WorkshopEstimate, 'versions' | 'current_total_gross' | 'overrun_warning'>

/** Gross total of the latest approved version, which the order is measured against; null without an approval. */
export function approvedTotalOf(estimate: Pick<WorkshopEstimate, 'versions'>): string | null {
  const approved = [...estimate.versions].reverse().find((version) => version.status === 'APPROVED')
  // AUT-3886: a partial approval covers less than the sent total.
  return approved?.approved_total_gross ?? approved?.total_gross ?? null
}

/**
 * Gross amount by which the order is above the approved estimate while the customer has not been told that amount
 * (AUT-2719): from the first cent, the same numbers as the Kostenrahmen. Null when the order is not above the approval,
 * nothing is approved, or the customer was told an amount at least as high as the current total.
 */
export function overApprovedAmount(estimate: EstimateTotals | null | undefined): number | null {
  if (!estimate) return null
  const approved = approvedTotalOf(estimate)
  if (approved === null || estimate.current_total_gross == null) return null
  const current = Number(estimate.current_total_gross)
  const over = Math.round((current - Number(approved)) * 100) / 100
  if (!Number.isFinite(over) || over <= 0) return null
  const told = estimate.overrun_warning?.notified_amount_gross
  if (told != null && Number(told) >= current - 0.005) return null
  return over
}
