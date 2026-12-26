import { useContext } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import {
  ApprovalLimitContext,
  approvalLimitAmounts,
  isApprovalLimitShown,
  type ApprovalLimitCheck,
} from '@/features/workshop/approval-limit'
import { cn, formatCurrency } from '@/lib/utils'

/** AUT-4588: a payer approval limit names the missing amount. */
function limitText(t: TFunction<'workshop'>, check: ApprovalLimitCheck, amounts: { limit: string; current: string }): string {
  if (!check.exceeded) return t('approvalLimitCheck.within', amounts)
  if (check.source !== 'PAYER') return t('approvalLimitCheck.exceeded', amounts)
  return t('payerApproval.exceeded', { limit: amounts.limit, missing: formatCurrency(Number(check.missing_gross)) })
}

/**
 * The intake approval limit in the estimate card (AUT-3894): over it the advisor has to ask the customer; within it
 * the limit is the approval, which holds only while no estimate was sent.
 */
export function ApprovalLimitLine({ orderStatus }: { orderStatus: string }) {
  const { t } = useTranslation('workshop')
  const check = useContext(ApprovalLimitContext)
  if (!check || !isApprovalLimitShown(orderStatus) || !(check.exceeded || check.covers_approval)) return null
  const amounts = approvalLimitAmounts(check)
  return (
    <p
      className={cn('text-sm', check.exceeded ? 'font-medium text-warning' : 'text-muted-foreground')}
      data-testid='approval-limit-line'
    >
      {limitText(t, check, amounts)}
    </p>
  )
}
