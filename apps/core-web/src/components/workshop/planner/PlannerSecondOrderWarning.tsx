import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { guardDateSave } from '@/components/ui/date-guard'
import type { SecondOrderConflict } from '@/features/workshop/second-order'

/** AUT-4395: the open order of the vehicle, with the confirmation of a second one. */
export function PlannerSecondOrderWarning({
  state,
  pending,
  blockedReason,
  onConfirm,
}: {
  state: { warning: SecondOrderConflict | null; confirm: () => void }
  pending: boolean
  /** The reason the save buttons are off; the confirmation is off with them. */
  blockedReason: unknown
  /** Sends the create again, after the warned order is added to the confirmed ones. */
  onConfirm: () => unknown
}) {
  const { t } = useTranslation('workshop')
  const { warning } = state
  if (!warning) return null
  // The same date guard as the save buttons: an unread date text must not send the previous date (AUT-3256).
  const confirmAndSend = guardDateSave(() => {
    state.confirm()
    return onConfirm()
  })
  return (
    <Alert data-testid="planner-second-order">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
        <span>{t('orderIntake.activeOrderConflict', { orderNumber: warning.orderNumber })}</span>
        <Link to={`/workshop/orders/${warning.orderId}`} className="inline-flex min-h-11 items-center underline">
          {t('orderIntake.openOrderNumber', { orderNumber: warning.orderNumber })}
        </Link>
        <Button type="button" size="sm" variant="outline" className="max-sm:min-h-11" disabled={pending || Boolean(blockedReason)} onClick={confirmAndSend}>
          {t('orderIntake.createSecondOrder')}
        </Button>
      </AlertDescription>
    </Alert>
  )
}
