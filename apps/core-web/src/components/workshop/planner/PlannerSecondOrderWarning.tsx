import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { SecondOrderConflict } from '@/features/workshop/second-order'

/** AUT-4395: the open order of the vehicle, with the confirmation of a second one. */
export function PlannerSecondOrderWarning({
  warning,
  pending,
  onConfirm,
}: {
  warning: SecondOrderConflict | null
  /** Saving is off: a request runs, or the save buttons name a reason. */
  pending: boolean
  onConfirm: () => void
}) {
  const { t } = useTranslation('workshop')
  if (!warning) return null
  return (
    <Alert data-testid="planner-second-order">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
        <span>{t('orderIntake.activeOrderConflict', { orderNumber: warning.orderNumber })}</span>
        <Link to={`/workshop/orders/${warning.orderId}`} className="inline-flex min-h-11 items-center underline">
          {t('orderIntake.openOrderNumber', { orderNumber: warning.orderNumber })}
        </Link>
        <Button type="button" size="sm" variant="outline" className="max-sm:min-h-11" disabled={pending} onClick={onConfirm}>
          {t('orderIntake.createSecondOrder')}
        </Button>
      </AlertDescription>
    </Alert>
  )
}
