import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useLoanerFleet, useOpenLoanerDamageOrder, useUpdateLoanerVehicle } from '@/api/loaner-vehicles'
import { useCreateWorkshopOrder } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { getErrorMessage } from '@/lib/error-utils'
import { LoanerCostBearerField, type LoanerDamageCostBearer } from './LoanerCostBearerField'

export type LoanerDamageFollowUp = {
  /** Loaner fleet vehicle with newly recorded damage. */
  vehicleId: string
  /** The returned booking that recorded the damage. */
  bookingId: string
  count: number
  /** The customer of the returned booking: the damage happened during their loan. */
  customerId: string
  /** One line per new damage; becomes the reported issue of the order. */
  reportedIssue: string
  odometer: number
  fuelLevel: number
}

type Props = {
  followUp: LoanerDamageFollowUp | null
  onClose: () => void
}

/** After a return with new damage: send the vehicle to the workshop or open a damage order. */
export function LoanerDamageFollowUpDialog({ followUp, onClose }: Props) {
  const vehicleId = followUp?.vehicleId ?? null
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const update = useUpdateLoanerVehicle()
  const createOrder = useCreateWorkshopOrder()
  const linkOrder = useOpenLoanerDamageOrder()
  const [costBearer, setCostBearer] = useState<LoanerDamageCostBearer | null>(null)
  const { data: fleet } = useLoanerFleet(undefined, { enabled: Boolean(vehicleId) })
  const fleetVehicleId = fleet?.data.find((entry) => entry.id === vehicleId)?.vehicleId

  async function toWorkshop() {
    if (!vehicleId) return
    try {
      await update.mutateAsync({ id: vehicleId, data: { status: 'MAINTENANCE' } })
      toast.success(t('loaner.toast.vehicleMaintenance'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.saveFailed')))
    }
  }

  async function createDamageOrder() {
    if (!followUp || !fleetVehicleId || !costBearer) return
    try {
      const order = await createOrder.mutateAsync({
        vehicleId: fleetVehicleId,
        customerId: followUp.customerId,
        odometer: followUp.odometer,
        fuelLevel: followUp.fuelLevel,
        reportedIssue: `${t('loaner.damage.costBearerLine', { value: t(`loaner.damage.bearer.${costBearer}`) })}\n${followUp.reportedIssue}`,
      })
      // The order exists and already blocks the car; a failed note must not invite a second order.
      await linkOrder
        .mutateAsync({ id: followUp.vehicleId, data: { bookingId: followUp.bookingId, orderId: order.id, costBearer } })
        .catch((error: unknown) => toast.error(getErrorMessage(error, t('loaner.damage.linkFailed'))))
      onClose()
      navigate(`/workshop/orders/${order.id}`)
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.damage.orderFailed')))
    }
  }

  const bearerReason = costBearer ? null : t('loaner.damage.costBearerRequired')

  return (
    <Dialog open={Boolean(vehicleId)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-w-md' data-testid='loaner-damage-followup'>
        <DialogHeader>
          <DialogTitle>{t('loaner.damage.followUpTitle', { count: followUp?.count ?? 0 })}</DialogTitle>
        </DialogHeader>
        <LoanerCostBearerField value={costBearer} onChange={setCostBearer} />
        <DialogFooter className='flex-col gap-2 sm:flex-col sm:space-x-0'>
          <Button className='h-11' disabled={update.isPending} onClick={toWorkshop}>
            {t('loaner.damage.followUpWorkshop')}
          </Button>
          <Button
            variant='outline'
            className='h-11'
            disabled={!fleetVehicleId || !costBearer || createOrder.isPending || linkOrder.isPending}
            aria-describedby={disabledReasonDescribedBy('loaner-damage-order-reason', bearerReason)}
            onClick={createDamageOrder}
          >
            {t('loaner.damage.followUpOrder')}
          </Button>
          <DisabledReason id='loaner-damage-order-reason' reason={bearerReason} />
          <Button variant='ghost' className='h-11' onClick={onClose}>
            {t('loaner.damage.followUpLater')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** State of the follow-up offer after a return with new damage. */
export function useLoanerDamageFollowUp() {
  const [followUp, setFollowUp] = useState<LoanerDamageFollowUp | null>(null)
  return { followUp, offer: setFollowUp }
}
