import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAcceptBookingRequest, type AcceptBookingRequestPayload, type BookingRequestItem } from '@/api/online-booking'
import { orderHref } from '@/components/workshop/BookingRequestOpenOrder'
import {
  getErrorBody,
  getErrorCode,
  getErrorMessage,
  getErrorStatus,
  ONLINE_BOOKING_REQUEST_ACCEPTED_CODE,
  VEHICLE_HAS_ACTIVE_ORDER_CODE,
} from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { parseOwnerConflict, type OwnerConflictVehicle } from '@/features/booking-requests/owner-conflict'
import { withSlot, type RescheduleSlot } from './reschedule-slot'

type OpenOrder = NonNullable<BookingRequestItem['openOrder']>

const ORDER_LINK_CODES: readonly string[] = [VEHICLE_HAS_ACTIVE_ORDER_CODE, ONLINE_BOOKING_REQUEST_ACCEPTED_CODE]

/** A 409 that names an order (live order of the vehicle, or the order a colleague made) keeps it one click away. */
export function activeOrderToastOptions(error: unknown, label: string, navigate: (to: string) => void) {
  const orderId = getErrorBody(error)?.orderId
  if (!ORDER_LINK_CODES.includes(getErrorCode(error) ?? '') || !orderId) return undefined
  return { action: { label, onClick: () => navigate(orderHref(orderId)) } }
}

/**
 * State of the accept dialog: plain accept or accept with another slot (AUT-1887),; the customer and vehicle choice lives in the dialog.
 * Every open starts clean, so a request never inherits another request's candidates, customer or slot.
 */
export function useAcceptFlow() {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const accept = useAcceptBookingRequest()
  const [acceptId, setAcceptId] = useState<string | null>(null)
  const [reschedule, setReschedule] = useState(false)
  // AUT-3776: book a second appointment although the plate has a live order.
  const [separate, setSeparate] = useState(false)
  const [slot, setSlot] = useState<RescheduleSlot | null>(null)
  // AUT-2330: a plate held by another customer keeps the dialog open and names the owner; the choice is retried with the vehicle.
  const [ownerConflict, setOwnerConflict] = useState<{ vehicle: OwnerConflictVehicle; selection: AcceptBookingRequestPayload } | null>(null)

  const open = (id: string, mode: { reschedule?: boolean; separate?: boolean } = {}) => {
    setOwnerConflict(null)
    setSlot(null)
    setReschedule(mode.reschedule === true)
    setSeparate(mode.separate === true)
    setAcceptId(id)
  }
  const close = () => {
    setOwnerConflict(null)
    setAcceptId(null)
    setReschedule(false)
    setSeparate(false)
    setSlot(null)
  }
  // The dialog sends the chosen customer and vehicle; the slot is added when another one was picked.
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
    // The "{{number}}" variant needs the number; without one the plain label applies (AUT-2520).
    const openOrderLabel = (number?: string | null) =>
      number ? t('bookingRequests.openOrder', { number }) : t('bookingRequests.openOrderAction')
    toast.success(
        t('bookingRequests.acceptedAt', {
          number: orderNumber ?? t('bookingRequests.order'),
          when: formatDateTime(slot?.startAt ?? reservedStartAt),
        }),
        orderId
          ? { action: { label: openOrderLabel(orderNumber), onClick: () => navigate(orderHref(orderId)) } }
          : undefined,
    )
  }
  // An attach payload (AUT-1890) joins the request to the plate's open order instead of scheduling a new one.
  const confirm = async (selection: AcceptBookingRequestPayload, reservedStartAt: string, attachTo?: OpenOrder | null) => {
    if (!acceptId) return
    try {
      const result = await accept.mutateAsync({ id: acceptId, data: withSlot(selection, slot) })
      notifyAccepted(result, reservedStartAt, attachTo)
    } catch (error: unknown) {
      const vehicle = parseOwnerConflict(error)
      if (vehicle) {
        setOwnerConflict({ vehicle, selection })
        return
      }
      toast.error(
        getErrorMessage(error, t('bookingRequests.acceptFailed')),
        activeOrderToastOptions(error, t('bookingRequests.openOrderAction'), navigate),
      )
      // AUT-3807: a refused value keeps the dialog and the typed corrections.
      if (getErrorStatus(error) === 400) return
    }
    close()
  }
  const useConflictVehicle = (reservedStartAt: string) => {
    if (!ownerConflict) return
    const { vehicle, selection } = ownerConflict
    setOwnerConflict(null)
    return confirm({ ...selection, vehicleId: vehicle.id }, reservedStartAt)
  }

  return {
    acceptId,
    reschedule,
    separate,
    slot,
    pending: accept.isPending,
    ownerConflict: ownerConflict?.vehicle ?? null,
    useConflictVehicle,
    // AUT-3807: the conflict holds the payload of the failed accept; after an edit only "accept" may send.
    clearOwnerConflict: () => setOwnerConflict(null),
    setSlot,
    openAccept: (id: string) => open(id),
    openSeparate: (id: string) => open(id, { separate: true }),
    openReschedule: (id: string) => open(id, { reschedule: true }),
    close,
    confirm,
  }
}
