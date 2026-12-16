import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useWorkshopOrderEstimate } from '@/api/workshop-estimates'
import { overApprovedAmount } from '@/features/workshop/estimate-over-approval'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { formatCurrency } from '@/lib/utils'

export interface CheckoutOverrunHintProps {
  orderId: string
  orderStatus: string
}

/**
 * One short warning line next to the footer total while the order is above the approved estimate and the customer has
 * not been told that amount, from the first cent (same numbers as the Kostenrahmen). It never blocks billing. It is shown to the roles that read
 * estimates only (the estimate is not requested for other roles) and not once the order is invoiced or cancelled.
 */
export function CheckoutOverrunHint({ orderId, orderStatus }: CheckoutOverrunHintProps) {
  const access = useAccess()
  if (!canManageWorkshopEstimates(access) || orderStatus === 'INVOICED' || orderStatus === 'CANCELLED') {
    return null
  }
  return <OverrunHintLine orderId={orderId} />
}

function OverrunHintLine({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const { data: estimate } = useWorkshopOrderEstimate(orderId)
  const over = overApprovedAmount(estimate)
  if (over === null) return null
  return (
    <div className="text-xs font-medium text-warning" data-testid="checkout-overrun-hint">
      {t('checkout.overApproval', { amount: formatCurrency(over) })}
    </div>
  )
}
