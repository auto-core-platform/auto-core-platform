import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { usePatchVehicleStock, vehicleStockKeys, type VehicleStockDetail } from '@/api/vehicle-stock'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { getErrorMessage } from '@/lib/error-utils'
import { viennaToday } from '@/lib/remaining-days'
import { DepositResolutionField } from './deposit-fields'
import { blockingExpiredReservation, type BlockingReservation } from './expired-reservation'
import {
  answerPatch,
  expectedReservation,
  hasDeposit,
  missingAnswer,
  NO_DEPOSIT_ANSWER,
  seenReservation,
  type DepositAnswer,
} from './stock-reservation'

function ReleaseQuestion({
  reservation,
  deposit,
  onCancel,
  onConfirm,
}: {
  reservation: BlockingReservation
  /** The deposit on the reservation; "" for none. */
  deposit: string
  onCancel: () => void
  onConfirm: (answer: DepositAnswer) => void
}) {
  const { t } = useTranslation('vehicleStock')
  const [answer, setAnswer] = useState<DepositAnswer>(NO_DEPOSIT_ANSWER)
  const reasonId = useId()
  const asksMoney = hasDeposit({ deposit })
  const missing = asksMoney ? missingAnswer(answer) : null
  const reason = missing ? t(`reservation.blocked.${missing}`) : null
  return (
    <AlertDialog open onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('reservation.expiredSale.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('reservation.expiredSale.question', { name: reservation.name, count: reservation.days })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {asksMoney ? <DepositResolutionField amount={deposit} value={answer} onChange={setAnswer} /> : null}
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 md:h-9">{t('reservation.cancel')}</AlertDialogCancel>
          <div className="flex flex-col gap-1">
            <AlertDialogAction
              className="h-11 md:h-9"
              disabled={reason !== null}
              aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
              onClick={() => onConfirm(answer)}
            >
              {t('reservation.expiredSale.action')}
            </AlertDialogAction>
            <DisabledReason id={reasonId} reason={reason} />
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** The question and, after "cancel", the way back to it. Mounted only while the reservation blocks the sale. */
function ExpiredReservationNotice({
  vehicle,
  reservation,
}: {
  vehicle: VehicleStockDetail
  reservation: BlockingReservation
}) {
  const { t } = useTranslation('vehicleStock')
  const queryClient = useQueryClient()
  const patch = usePatchVehicleStock(vehicle.id)
  const [asking, setAsking] = useState(true)
  const seen = seenReservation(vehicle)

  const release = async (answer: DepositAnswer) => {
    setAsking(false)
    try {
      await patch.mutateAsync({ reserved_for_customer_id: null, ...expectedReservation(seen), ...answerPatch(answer) })
    } catch (error) {
      toast.error(getErrorMessage(error, t('stockDetail.saveFailed')))
      // Someone else may have changed the reservation: the next question is about the one that is there now.
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    }
  }

  return (
    <>
      <Alert variant="destructive" data-testid="expired-reservation-notice">
        <AlertDescription className="flex flex-col items-start gap-2">
          {t('reservation.expiredSale.pending', { name: reservation.name })}
          <Button
            variant="outline"
            className="h-11 md:h-9"
            data-action-exempt="ui-state"
            disabled={patch.isPending}
            onClick={() => setAsking(true)}
          >
            {t('reservation.expiredSale.action')}
          </Button>
        </AlertDescription>
      </Alert>
      {asking ? (
        <ReleaseQuestion
          reservation={reservation}
          deposit={seen.deposit}
          onCancel={() => setAsking(false)}
          onConfirm={(answer) => void release(answer)}
        />
      ) : null}
    </>
  )
}

/**
 * AUT-3596: selling to another customer while an expired reservation stands asks once whether to release it.
 * `editable` turns false until then, so the draft is not saved into the server's refusal.
 */
export function useExpiredReservationGate({
  vehicle,
  buyer,
  sale,
  locked,
}: {
  vehicle: VehicleStockDetail | undefined
  buyer: { id: string } | null | undefined
  sale: { financing?: { driver_customer_id: string | null } | null } | undefined
  /** True on a sale that can no longer be edited. */
  locked: boolean
}) {
  const buyerId = buyer?.id
  const driverId = sale?.financing?.driver_customer_id
  const reservation = locked ? null : blockingExpiredReservation(vehicle, buyerId, driverId, viennaToday())
  const { t } = useTranslation('vehicleStock')
  const pendingReason = reservation ? t('reservation.expiredSale.pending', { name: reservation.name }) : null
  // Another buyer is another question.
  const notice = reservation && vehicle ? (
    <ExpiredReservationNotice key={buyerId} vehicle={vehicle} reservation={reservation} />
  ) : null
  return { editable: !locked && reservation === null, notice, pendingReason }
}
