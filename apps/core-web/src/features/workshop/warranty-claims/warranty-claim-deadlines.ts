import type { WarrantyClaimStatus } from '@/api/types'
import { daysUntil, viennaToday } from '@/lib/remaining-days'

export type DeadlineClaim = {
  status: WarrantyClaimStatus
  submitByDate?: string | null
  followUpDate?: string | null
  createdAt: string
}

/** "Submit by" is over only while the claim has not been submitted. `today` and the days are `YYYY-MM-DD`. */
export function isSubmitByOverdue(claim: Pick<DeadlineClaim, 'status' | 'submitByDate'>, today: string): boolean {
  return claim.status === 'DRAFT' && Boolean(claim.submitByDate) && claim.submitByDate! < today
}

export function isFollowUpOverdue(claim: Pick<DeadlineClaim, 'status' | 'followUpDate'>, today: string): boolean {
  return claim.status !== 'CLOSED' && Boolean(claim.followUpDate) && claim.followUpDate! < today
}

export function isClaimOverdue(claim: DeadlineClaim, today: string): boolean {
  return isSubmitByOverdue(claim, today) || isFollowUpOverdue(claim, today)
}

/** The day the claim waits for, in the order the API sorts by; `null` without one. */
function nextDeadline(claim: DeadlineClaim): string | null {
  if (claim.status === 'CLOSED') return null
  const days = [claim.status === 'DRAFT' ? claim.submitByDate : null, claim.followUpDate].filter(
    (day): day is string => Boolean(day),
  )
  return days.sort()[0] ?? null
}

/** Days since the claim was filed, on the site's calendar. */
export function claimAgeDays(createdAt: string, today: string): number {
  return Math.max(0, daysUntil(today, viennaToday(new Date(createdAt))))
}

export type OrderClaimSummary = {
  status: WarrantyClaimStatus
  overdue: boolean
  /** Further claims of the order that are not closed. */
  more: number
}

/** What the order page says about its claims: the open one that is due first, else that all are closed. */
export function summarizeOrderClaims(claims: readonly DeadlineClaim[], today: string): OrderClaimSummary | null {
  if (claims.length === 0) return null
  const open = claims.filter((claim) => claim.status !== 'CLOSED')
  if (open.length === 0) return { status: 'CLOSED', overdue: false, more: 0 }
  const rank = (claim: DeadlineClaim) =>
    `${isClaimOverdue(claim, today) ? 0 : 1}|${nextDeadline(claim) ?? '9999-99-99'}|${claim.createdAt}`
  const first = [...open].sort((a, b) => rank(a).localeCompare(rank(b)))[0]!
  return { status: first.status, overdue: open.some((claim) => isClaimOverdue(claim, today)), more: open.length - 1 }
}
