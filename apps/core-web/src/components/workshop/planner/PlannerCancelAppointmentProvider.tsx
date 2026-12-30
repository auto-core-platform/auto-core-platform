import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useWorkshopOrder, type CancelReason, type PlannerBooking } from '@/api/workshop'
import { OrderCancelStep } from '@/pages/workshop/components/OrderCancelStep'
import { PlannerCancelAppointmentContext } from './planner-cancel-appointment'

type Request = { orderId: string; reason: CancelReason }

/** The cancel confirmation of the order page, opened from a card: the order is loaded first. */
function CancelAppointment({ request, onClose }: { request: Request; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const { data: order, isError } = useWorkshopOrder(request.orderId)
  React.useEffect(() => {
    // A failed refetch keeps the loaded order and what was typed in the open dialog.
    if (!isError || order) return
    toast.error(t('noShow.loadFailed'))
    onClose()
  }, [isError, order, onClose, t])
  if (!order) return null
  return <OrderCancelStep order={order} reason={request.reason} onClose={onClose} />
}

/** Holds the dialog on page level: the cancelled card leaves the grid. */
export function PlannerCancelAppointmentProvider({ children }: { children: React.ReactNode }) {
  const [request, setRequest] = React.useState<Request | null>(null)
  const open = React.useCallback(
    (booking: PlannerBooking, noShow: boolean) =>
      setRequest({ orderId: booking.orderId, reason: noShow ? 'NO_SHOW' : 'CUSTOMER_CANCELLED' }),
    [],
  )
  const close = React.useCallback(() => setRequest(null), [])
  return (
    <PlannerCancelAppointmentContext.Provider value={open}>
      {children}
      {request && <CancelAppointment request={request} onClose={close} />}
    </PlannerCancelAppointmentContext.Provider>
  )
}
