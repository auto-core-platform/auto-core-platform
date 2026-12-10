import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import {
  getCustomerCandidates,
  useAcceptBookingRequest,
  type BookingCustomerCandidate,
  type BookingRequestItem,
} from '@/api/online-booking'
import { orderHref } from '@/components/workshop/BookingRequestOpenOrder'
import { getErrorBody, getErrorCode, getErrorMessage, VEHICLE_HAS_ACTIVE_ORDER_CODE } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { buildAcceptPayload, type RescheduleSlot } from './reschedule-slot'

type OpenOrder = NonNullable<BookingRequestItem['openOrder']>

/** A 409 for a vehicle with a live order keeps the order one click away. */
function activeOrderToastOptions(error: unknown, label: string, navigate: (to: string) => void) {
  const orderId = getErrorBody(error)?.orderId
  if (getErrorCode(error) !== VEHICLE_HAS_ACTIVE_ORDER_CODE || !orderId) return undefined
  return { action: { label, onClick: () => navigate(orderHref(orderId)) } }
}

/**
 * State of the accept dialog: plain accept or accept with another slot (AUT-1887), plus the customer pick of a 409.
 * Every open starts clean, so a request never inherits another request's candidates, customer or slot.
 */
export function useAcceptFlow() {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const accept = useAcceptBookingRequest()
  const [acceptId, setAcceptId] = useState<string | null>(null)
  const [reschedule, setReschedule] = useState(false)
  const [candidates, setCandidates] = useState<BookingCustomerCandidate[]>([])
  const [customerId, setCustomerId] = useState<string | null>(null)
  const [slot, setSlot] = useState<RescheduleSlot | null>(null)

  const open = (id: string, withSlot: boolean) => {
    setCandidates([])
    setCustomerId(null)
    setSlot(null)
    setReschedule(withSlot)
    setAcceptId(id)
  }
  const close = () => {
    setAcceptId(null)
    setCandidates([])
    setCustomerId(null)
    setReschedule(false)
    setSlot(null)
  }
  // A 409 with candidates keeps the dialog open so staff pick the customer; the next accept sends `customerId`.
  const notifyAccepted = (
    result: { orderId?: string | null; orderNumber?: string | null },
    reservedStartAt: string,
    attachTo?: OpenOrder | null,
  ) => {
    if (attachTo) {
      toast.success(t('bookingRequests.attached', { orderNumber: attachTo.orderNumber }), {
        action: { label: t('bookingRequests.openOrderAction'), onClick: () => navigate(orderHref(attachTo.id)) },
      })
      return
    }
    const { orderId, orderNumber } = result
    toast.success(
      t('bookingRequests.acceptedAt', {
        number: orderNumber ?? t('bookingRequests.order'),
        when: formatDateTime(slot?.startAt ?? reservedStartAt),
      }),
      orderId
        ? { action: { label: t('bookingRequests.openOrder'), onClick: () => navigate(orderHref(orderId)) } }
        : undefined,
    )
  }
  // With an open order of the plate (AUT-1890) the request joins that order instead of scheduling a new one.
  const confirm = async (reservedStartAt: string, attachTo?: OpenOrder | null) => {
    if (!acceptId) return
    try {
      const result = await accept.mutateAsync({
        id: acceptId,
        data: attachTo ? { attachToOrderId: attachTo.id } : buildAcceptPayload(customerId, slot),
      })
      notifyAccepted(result, reservedStartAt, attachTo)
      close()
    } catch (error: unknown) {
      const found = getCustomerCandidates(error)
      if (found.length > 0) {
        setCandidates(found)
        setCustomerId(null)
        return
      }
      toast.error(
        getErrorMessage(error, t('bookingRequests.acceptFailed')),
        activeOrderToastOptions(error, t('bookingRequests.openOrderAction'), navigate),
      )
      close()
    }
  }

  return {
    acceptId,
    reschedule,
    candidates,
    customerId,
    slot,
    pending: accept.isPending,
    setCustomerId,
    setSlot,
    openAccept: (id: string) => open(id, false),
    openReschedule: (id: string) => open(id, true),
    close,
    confirm,
  }
}
