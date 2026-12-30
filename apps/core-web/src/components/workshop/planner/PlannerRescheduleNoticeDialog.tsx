import { useState, type ComponentProps } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Mail, Phone, BellOff, Undo2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { workshopKeys } from '@/api/workshop'
import { workshopCommunicationKeys } from '@/api/workshop-communications'
import { useRecordRescheduleNotice, type RescheduleNoticeDecision } from '@/api/workshop-reschedule-notice'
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
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import type { PlannerMove, RescheduleNoticeTarget } from './planner-reschedule-notice'
import { PlannerPickupOffer } from './PlannerPickupOffer'

// Both mean there is nothing left to tell the customer: a refresh drops the marker.
const SETTLED_CODES = ['RESCHEDULE_NOTICE_NOT_PENDING', 'RESCHEDULE_NOTICE_NOT_SCHEDULED']

const OPTIONS = [
  { decision: 'EMAIL', icon: Mail, labelKey: 'planner.rescheduleNotice.email' },
  { decision: 'PHONE', icon: Phone, labelKey: 'planner.rescheduleNotice.phone' },
  { decision: 'NOT_NEEDED', icon: BellOff, labelKey: 'planner.rescheduleNotice.notNeeded' },
] as const

function MoveSummary({ move }: { move: PlannerMove }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="text-sm text-muted-foreground" data-testid="planner-reschedule-notice-move">
      <p>{t('planner.rescheduleNotice.before', { slot: move.previousLabel })}</p>
      <p>{t('planner.rescheduleNotice.after', { slot: move.nextLabel })}</p>
    </div>
  )
}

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
function OrderExtras(props: ComponentProps<typeof PlannerPickupOffer>) {
  return (
    <>
      <PlannerPickupOffer {...props} />
      <AppointmentMailPreview request={{ kind: 'reschedule', orderId: props.target.orderId }} />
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
  const queryClient = useQueryClient()
  // Kept with the target it happened on: the dialog stays mounted, so the next move must not show it.
  const [failed, setFailed] = useState<{ target: RescheduleNoticeTarget; message: string } | null>(null)
  const error = failed && failed.target === target ? failed.message : null
  const record = useRecordRescheduleNotice()
  const [undoing, setUndoing] = useState(false)
  const [savingPickup, setSavingPickup] = useState(false)
  const busy = record.isPending || undoing || savingPickup
  const move = target?.move

  const refresh = (orderId: string) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: workshopKeys.planner() }),
      queryClient.invalidateQueries({ queryKey: [...workshopKeys.all, 'capacity'] }),
      queryClient.invalidateQueries({ queryKey: workshopCommunicationKeys.order(orderId) }),
      queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) }),
    ])

  const choose = async (decision: RescheduleNoticeDecision) => {
    if (!target) return
    setFailed(null)
    try {
      await record.mutateAsync({ orderId: target.orderId, decision })
      toast.success(t(`planner.rescheduleNotice.saved.${decision}`))
      await refresh(target.orderId)
      onClose()
    } catch (failure: unknown) {
      if (SETTLED_CODES.includes(getErrorCode(failure) ?? '')) {
        await refresh(target.orderId)
        onClose()
        return
      }
      setFailed({ target, message: getErrorMessage(failure, t('planner.rescheduleNotice.error')) })
    }
  }

  // Taking the move back informs nobody: the server clears the pending marker on the old start.
  const undoMove = async (shown: RescheduleNoticeTarget, accepted: PlannerMove) => {
    setFailed(null)
    setUndoing(true)
    const failure = await accepted.undo()
    setUndoing(false)
    if (failure === null) onClose()
    else setFailed({ target: shown, message: failure })
  }

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !undoing && !savingPickup) {
          setFailed(null)
          onClose()
        }
      }}
    >
      <DialogContent aria-describedby={undefined} data-testid="planner-reschedule-notice-dialog">
        <DialogHeader>
          <DialogTitle>{t('planner.rescheduleNotice.title')}</DialogTitle>
          <TargetLine target={target} />
          {move ? <MoveSummary move={move} /> : null}
        </DialogHeader>
        {error ? (
          <Alert variant="destructive" data-testid="planner-reschedule-notice-error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {target ? <OrderExtras key={target.orderId} target={target} disabled={busy} onSaving={setSavingPickup} /> : null}
        <div className="flex flex-col gap-2">
          {OPTIONS.map(({ decision, icon: Icon, labelKey }) => (
            <Button
              key={decision}
              variant={decision === 'EMAIL' ? 'default' : 'outline'}
              className="min-h-11 justify-start"
              disabled={busy}
              data-testid={`planner-reschedule-notice-${decision}`}
              onClick={() => void choose(decision)}
            >
              <Icon className="size-4" aria-hidden />
              {t(labelKey)}
            </Button>
          ))}
        </div>
        <DialogFooter>
          <Button
            variant="ghost"
            className="min-h-11"
            disabled={busy}
            onClick={() => {
              setFailed(null)
              onClose()
            }}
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
