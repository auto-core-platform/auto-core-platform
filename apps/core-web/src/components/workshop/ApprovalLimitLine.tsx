import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { ApprovalLimitContext, approvalLimitAmounts, isApprovalLimitShown } from '@/features/workshop/approval-limit'
import { cn } from '@/lib/utils'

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
      {check.exceeded ? t('approvalLimitCheck.exceeded', amounts) : t('approvalLimitCheck.within', amounts)}
    </p>
  )
}
