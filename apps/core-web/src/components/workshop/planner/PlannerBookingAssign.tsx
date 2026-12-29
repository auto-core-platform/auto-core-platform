import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAssignBoard, type PlannerBooking } from '@/api/workshop'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { runAssignWorkshopOrderMechanic } from '@/features/actions/work-order-row-actions'
import { formatLocalDate } from '@/features/workshop/planner/planner-time'
import { formatIsoDateOnly } from '@/lib/format'
import type { PlannerCardMechanicOption } from './planner-mechanic-options'

/** How long the "assigned" toast offers "Rückgängig". */
const ASSIGN_UNDO_MS = 10_000

const stop = (event: React.SyntheticEvent) => event.stopPropagation()

/**
 * Mechanic change from the planner card (AUT-4124): asks before assigning a booked mechanic and names the
 * result in a toast that can take it back.
 */
export function usePlannerCardAssign(booking: PlannerBooking) {
  const { t } = useTranslation('workshop')
  const assignBoard = useAssignBoard()
  const [asking, setAsking] = React.useState<PlannerCardMechanicOption | null>(null)

  const run = (
    to: { id: string | null; name: string | null },
    from: string | null | undefined,
    announce?: () => void,
  ) =>
    void runAssignWorkshopOrderMechanic(booking.orderId, to.id, from, assignBoard.mutateAsync, t, {
      to: to.name,
      announce,
    })

  const assign = (to: { id: string | null; name: string | null }) => {
    const previous = { id: booking.mechanicId ?? null, name: booking.mechanicName ?? null }
    const message = to.id
      ? t('planner.bookingMenu.assigned', { name: to.name })
      : t('planner.bookingMenu.removed', { name: previous.name })
    run(to, booking.mechanicId, () =>
      toast.success(message, {
        duration: ASSIGN_UNDO_MS,
        action: { label: t('planner.bookingMenu.undo'), onClick: () => run(previous, to.id) },
      }),
    )
  }

  return {
    isPending: assignBoard.isPending,
    pick: (option: PlannerCardMechanicOption) => (option.busy ? setAsking(option) : assign(option)),
    unassign: () => assign({ id: null, name: null }),
    asking,
    confirm: () => {
      if (asking) assign(asking)
      setAsking(null)
    },
    cancel: () => setAsking(null),
  }
}

type DialogProps = {
  booking: PlannerBooking
  timezone: string
  state: Pick<ReturnType<typeof usePlannerCardAssign>, 'asking' | 'confirm' | 'cancel'>
}

/** The same question as a drop on a booked mechanic, for the card menu. */
export function PlannerBusyMechanicDialog({ booking, timezone, state }: DialogProps) {
  const { t } = useTranslation('workshop')
  const { asking, confirm, cancel } = state
  if (!asking) return null
  return (
    // The portal bubbles through React to the card, which would open the order or start a drag.
    <div role="presentation" className="contents" onClick={stop} onPointerDown={stop} onKeyDown={stop}>
      <AlertDialog open onOpenChange={(open) => !open && cancel()}>
        <AlertDialogContent data-testid="planner-busy-mechanic-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('planner.moveMechanic.overlapTitle', {
                name: asking.name,
                date: formatIsoDateOnly(formatLocalDate(new Date(booking.scheduledStartAt), timezone)),
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('planner.bookingMenu.busyDescription', {
                orderNumber: booking.orderNumber,
                other: asking.busy?.orderNumber,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:space-x-0">
            <Button type="button" variant="ghost" className="min-h-11" onClick={cancel}>
              {t('planner.moveMechanic.cancel')}
            </Button>
            <Button type="button" className="min-h-11" onClick={confirm}>
              {t('planner.bookingMenu.assignAnyway')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
