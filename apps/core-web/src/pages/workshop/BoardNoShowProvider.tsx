import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { boardKeys, useWorkshopOrder } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { PlannerRescheduleNoticeDialog } from '@/components/workshop/planner/PlannerRescheduleNoticeDialog'
import {
  rescheduleNoticeAfterMove,
  type RescheduleNoticeTarget,
} from '@/components/workshop/planner/planner-reschedule-notice'
import { MoveAppointmentDialog } from '@/components/workshop/reschedule/MoveAppointmentDialog'
import { WorkshopOrderIntakeDialog } from '@/components/workshop/WorkshopOrderIntakeDialog'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { BoardNoShowContext, type BoardNoShowAction } from './board-no-show-context'
import { OrderCancelDialog } from './components/OrderCancelDialog'
import { hasOrderStagedParts, useWorkshopOrderCancel } from './hooks/useWorkshopOrderCancel'
import { useWorkshopOrderSchedule } from './hooks/useWorkshopOrderSchedule'

type Request = { orderId: string; action: BoardNoShowAction }

type StepProps = { order: WorkshopOrder; onClose: () => void }

function MoveStep({ order, onClose, onNotice }: StepProps & { onNotice: (notice: RescheduleNoticeTarget | null) => void }) {
  const { moveTarget } = useWorkshopOrderSchedule(order)
  const navigate = useNavigate()
  const hasTarget = moveTarget !== null
  // Without a booked bay and window there is nothing to move: the order page is where they get booked.
  useEffect(() => {
    if (!hasTarget) navigate(`/workshop/orders/${order.id}`)
  }, [hasTarget, navigate, order.id])
  return (
    <MoveAppointmentDialog
      target={moveTarget}
      timezone={DEFAULT_TIME_ZONE}
      onClose={onClose}
      onMoved={(moved, window, saved) => onNotice(rescheduleNoticeAfterMove(moved, window, saved))}
    />
  )
}

function CancelStep({ order, onClose }: StepProps) {
  const cancel = useWorkshopOrderCancel(order.id, hasOrderStagedParts(order), true, undefined, 'NO_SHOW')
  useEffect(() => {
    if (!cancel.open) onClose()
  }, [cancel.open, onClose])
  return <OrderCancelDialog cancel={cancel} />
}

/** The dialogs of the order page, opened from the card: the order is loaded first, so their rules stay the same. */
function NoShowDialog({
  request,
  onClose,
  onNotice,
}: {
  request: Request
  onClose: () => void
  onNotice: (notice: RescheduleNoticeTarget | null) => void
}) {
  const { t } = useTranslation('workshop')
  const { data: order, isError } = useWorkshopOrder(request.orderId)
  useEffect(() => {
    // A failed refetch keeps the loaded order: the open dialog and what was typed in it stay.
    if (!isError || order) return
    toast.error(t('noShow.loadFailed'))
    onClose()
  }, [isError, order, onClose, t])
  if (!order) return null
  if (request.action === 'move') return <MoveStep order={order} onClose={onClose} onNotice={onNotice} />
  if (request.action === 'cancel') return <CancelStep order={order} onClose={onClose} />
  return (
    <WorkshopOrderIntakeDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      initialVehicleId={order.vehicle.id}
      scheduledOrderId={order.id}
      offerCheckIn
    />
  )
}

/** Holds the no-show dialogs on page level: the card may leave the board once its appointment moves. */
export function BoardNoShowProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [request, setRequest] = useState<Request | null>(null)
  const [notice, setNotice] = useState<RescheduleNoticeTarget | null>(null)
  const open = useCallback((orderId: string, action: BoardNoShowAction) => setRequest({ orderId, action }), [])
  const close = useCallback(() => {
    setRequest(null)
    void queryClient.invalidateQueries({ queryKey: boardKeys.active() })
  }, [queryClient])
  return (
    <BoardNoShowContext.Provider value={open}>
      {children}
      {request && <NoShowDialog request={request} onClose={close} onNotice={setNotice} />}
      <PlannerRescheduleNoticeDialog target={notice} onClose={() => setNotice(null)} />
    </BoardNoShowContext.Provider>
  )
}
