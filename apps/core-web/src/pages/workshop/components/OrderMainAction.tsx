import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useWorkshopCheckIn } from '@/api/workshop-check-in'
import { Button } from '@/components/ui/button'
import { focusCheckout } from '@/components/workshop/EstimateNextSteps'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'

/** Main order action: check-in until it is completed, then the next step (billing). */
export function OrderMainAction({ orderId, checkInHref }: { orderId: string; checkInHref: string }) {
  const { t } = useTranslation('workshop')
  const { data, isSuccess } = useWorkshopCheckIn(orderId)

  if (isSuccess && data?.status === 'COMPLETED') {
    return (
      <Button
        type="button"
        variant="default"
        className="min-h-11"
        data-action-id={ENTITY_ACTION_IDS.workOrderCheckout}
        data-testid="workshop-order-next-step"
        onClick={focusCheckout}
      >
        {t('estimateCard.nextSteps.toBilling')}
      </Button>
    )
  }
  return (
    <Button
      variant="default"
      className="min-h-11"
      data-action-id={ENTITY_ACTION_IDS.workOrderCheckIn}
      asChild
    >
      <Link to={checkInHref} data-testid="workshop-order-check-in-link">
        {t('orderHeader.startCheckIn')}
      </Link>
    </Button>
  )
}
