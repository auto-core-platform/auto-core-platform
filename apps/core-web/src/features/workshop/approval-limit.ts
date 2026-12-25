import { createContext } from 'react'
import type { WorkshopOrder } from '@/api/types'
import { formatCurrency } from '@/lib/utils'

/** AUT-3894: the order against the intake approval limit, as the server computed it. */
export type ApprovalLimitCheck = NonNullable<WorkshopOrder['approvalLimitCheck']>

/** Hands the order's check to the line inside the estimate card, which only knows the order by id. */
export const ApprovalLimitContext = createContext<ApprovalLimitCheck | null>(null)

export function approvalLimitAmounts(check: ApprovalLimitCheck): { limit: string; current: string } {
  return {
    limit: formatCurrency(check.limit_cents / 100),
    current: formatCurrency(Number(check.current_gross)),
  }
}

/** An invoiced or cancelled order has nothing left to ask the customer about. */
export function isApprovalLimitShown(orderStatus: string): boolean {
  return orderStatus !== 'INVOICED' && orderStatus !== 'CANCELLED'
}
