import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useWorkshopOrderEstimate } from '@/api/workshop-estimates'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { formatCurrency } from '@/lib/utils'

/** Gross amount above the approved estimate while the customer still has to be told, or null (AUT-2719, ADR §1). */
export function overApprovedAmount(
  overrun: { approved_total_gross: string; current_total_gross: string; requires_customer_notice: boolean } | null | undefined,
): number | null {
  if (!overrun?.requires_customer_notice) return null
  const over = Number(overrun.current_total_gross) - Number(overrun.approved_total_gross)
  return Number.isFinite(over) && over > 0 ? over : null
}

export interface CheckoutOverrunHintProps {
  orderId: string
  orderStatus: string
}

/**
 * One short warning line next to the footer total. It never blocks billing. It is shown to the roles that read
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
  const over = overApprovedAmount(estimate?.overrun_warning)
  if (over === null) return null
  return (
    <div className="text-xs font-medium text-warning" data-testid="checkout-overrun-hint">
      {t('checkout.overApproval', { amount: formatCurrency(over) })}
    </div>
  )
}
