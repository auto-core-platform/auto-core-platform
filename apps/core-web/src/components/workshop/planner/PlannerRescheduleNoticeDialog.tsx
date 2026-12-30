import type { ComponentProps } from 'react'
import { Undo2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AppointmentMailPreview } from '@/components/workshop/AppointmentMailPreview'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { RescheduleNoticeTarget } from './planner-reschedule-notice'
import { PlannerPickupOffer } from './PlannerPickupOffer'
import {
  RescheduleNoticeCallResult,
  RescheduleNoticeChoices,
  RescheduleNoticeContact,
  RescheduleNoticeSlots,
} from './PlannerRescheduleNoticeDetails'
import { useRescheduleNoticeDialog } from './use-reschedule-notice-dialog'

/** Order number and, when known, the customer of the moved appointment. */
function TargetLine({ target }: { target: RescheduleNoticeTarget | null }) {
  const { t } = useTranslation('workshop')
  return (
    <p className="text-sm font-medium" data-testid="planner-reschedule-notice-target">
      {target?.customerName
        ? t('planner.rescheduleNotice.targetNamed', {
            orderNumber: target.orderNumber,
            customer: target.customerName,
          })
        : t('planner.rescheduleNotice.target', { orderNumber: target?.orderNumber ?? '' })}
    </p>
  )
}

/** What depends on the order behind the dialog; keyed by it, so the next move starts fresh. */
function OrderExtras({ showMail, ...props }: ComponentProps<typeof PlannerPickupOffer> & { showMail: boolean }) {
  return (
    <>
      <PlannerPickupOffer {...props} />
      {showMail ? <AppointmentMailPreview request={{ kind: 'reschedule', orderId: props.target.orderId }} /> : null}
    </>
  )
}

/** After a customer appointment moved: email the customer, call them, or note that no notice is needed (AUT-2078). */
export function PlannerRescheduleNoticeDialog({
  target,
  onClose,
}: {
  target: RescheduleNoticeTarget | null
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  const { open, status, error, busy, onTheCall, dismissable, setSavingPickup, choose, close, call, missed, undoMove } =
    useRescheduleNoticeDialog(target, onClose)
  const move = target?.move

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && dismissable) close()
      }}
    >
      <DialogContent aria-describedby={undefined} data-testid="planner-reschedule-notice-dialog">
        <DialogHeader>
          <DialogTitle>{t('planner.rescheduleNotice.title')}</DialogTitle>
          <TargetLine target={target} />
          <RescheduleNoticeSlots move={move} status={status} />
        </DialogHeader>
        <RescheduleNoticeContact status={status} />
        {error ? (
          <Alert variant="destructive" data-testid="planner-reschedule-notice-error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {target ? (
          <OrderExtras
            key={target.orderId}
            target={target}
            disabled={busy}
            onSaving={setSavingPickup}
            showMail={!status?.emailBlock}
          />
        ) : null}
        {onTheCall ? (
          <RescheduleNoticeCallResult busy={busy} onReached={() => void choose('PHONE')} onMissed={missed} />
        ) : (
          <RescheduleNoticeChoices
            emailBlock={status?.emailBlock}
            busy={busy}
            onChoose={(decision) => void choose(decision)}
            onCall={call}
          />
        )}
        <DialogFooter>
          <Button
            variant="ghost"
            className="min-h-11"
            disabled={busy}
            onClick={close}
          >
            {t('planner.rescheduleNotice.later')}
          </Button>
          {target && move ? (
            <Button
              variant="outline"
              className="min-h-11"
              disabled={busy}
              data-testid="planner-reschedule-notice-undo"
              onClick={() => void undoMove(target, move)}
            >
              <Undo2 className="size-4" aria-hidden />
              {t('planner.rescheduleNotice.undo')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
