import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { buildPlannerCreateHref } from '@/features/workshop/planner/free-slots'
import type { WorkshopEstimateStatus } from '@/api/workshop-estimates'

const CHECKOUT_FOOTER_ID = 'order-checkout'

function focusCheckout() {
  const footer = document.getElementById(CHECKOUT_FOOTER_ID)
  footer?.scrollIntoView({ block: 'end' })
  footer?.querySelector<HTMLElement>('button')?.focus()
}

/** After the customer decided: approved goes on to the planner (vehicle prefilled), declined to closing the order. */
export function EstimateNextSteps({
  status,
  vehicleId,
  canEdit,
}: {
  status: WorkshopEstimateStatus | undefined
  vehicleId?: string | null
  canEdit: boolean
}) {
  const { t } = useTranslation('workshop')
  if (!canEdit) return null
  const action =
    status === 'APPROVED' && vehicleId ? (
      <Button asChild size='sm' className='min-h-11'>
        <Link to={buildPlannerCreateHref({ vehicleId })}>{t('estimateCard.nextSteps.planAppointment')}</Link>
      </Button>
    ) : status === 'DECLINED' ? (
      <Button type='button' size='sm' variant='outline' className='min-h-11' onClick={focusCheckout}>
        {t('estimateCard.nextSteps.closeOrder')}
      </Button>
    ) : null
  if (!action) return null
  return (
    <div className='flex flex-wrap items-center gap-2' role='group' aria-label={t('estimateCard.nextSteps.label')} data-testid='estimate-next-steps'>
      {action}
    </div>
  )
}
