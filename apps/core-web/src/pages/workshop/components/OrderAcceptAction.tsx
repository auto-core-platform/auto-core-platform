import { useTranslation } from 'react-i18next'
import type { WorkshopOrder } from '@/api/types'
import { Button } from '@/components/ui/button'
import { WorkshopOrderIntakeDialog } from '@/components/workshop/WorkshopOrderIntakeDialog'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'

/**
 * The ONE primary action of a planned order (SCHEDULED): "Fahrzeug annehmen" opens the intake dialog for this
 * appointment. Submitting takes over the same order (SCHEDULED -> INTAKE) and opens the vehicle check-in (AUT-2626).
 * Cmd+K reaches the same dialog through `?action=workOrder.accept`.
 */
export function OrderAcceptAction({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const { open, onOpenChange } = useActionDialogParam(ENTITY_ACTION_IDS.workOrderAccept)
  return (
    <>
      <Button
        size="lg"
        className="max-md:min-h-11 max-md:px-4"
        data-action-id={ENTITY_ACTION_IDS.workOrderAccept}
        data-testid="workshop-order-accept"
        onClick={() => onOpenChange(true)}
      >
        {t('orders.list.actions.accept')}
      </Button>
      {open ? (
        <WorkshopOrderIntakeDialog
          open
          onOpenChange={onOpenChange}
          initialVehicleId={order.vehicle.id}
          scheduledOrderId={order.id}
          offerCheckIn
        />
      ) : null}
    </>
  )
}
