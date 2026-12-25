import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { approvalLimitAmounts, isApprovalLimitShown, type ApprovalLimitCheck } from '@/features/workshop/approval-limit'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'

/** AUT-3894: one short warning next to the footer total while the order is above the intake approval limit. */
export function CheckoutApprovalLimitHint({ check, orderStatus }: { check?: ApprovalLimitCheck | null; orderStatus: string }) {
  if (!check?.exceeded || !isApprovalLimitShown(orderStatus)) return null
  return <ExceededLine check={check} />
}

/** Own component: the permissions are only read once there is something to show. */
function ExceededLine({ check }: { check: ApprovalLimitCheck }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  if (!canManageWorkshopEstimates(access)) return null
  return (
    <div className='text-xs font-medium text-warning' data-testid='checkout-approval-limit-hint'>
      {t('approvalLimitCheck.footer', approvalLimitAmounts(check))}
    </div>
  )
}
