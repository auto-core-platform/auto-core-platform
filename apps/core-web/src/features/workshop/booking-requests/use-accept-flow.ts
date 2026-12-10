import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getCustomerCandidates, useAcceptBookingRequest, type BookingCustomerCandidate } from '@/api/online-booking'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { buildAcceptPayload, type RescheduleSlot } from './reschedule-slot'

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
  const confirm = async (reservedStartAt: string) => {
    if (!acceptId) return
    try {
      const { orderId, orderNumber } = await accept.mutateAsync({
        id: acceptId,
        data: buildAcceptPayload(customerId, slot),
      })
      toast.success(
        t('bookingRequests.acceptedAt', {
          number: orderNumber ?? t('bookingRequests.order'),
          when: formatDateTime(slot?.startAt ?? reservedStartAt),
        }),
        orderId
          ? {
              action: {
                label: t('bookingRequests.openOrder'),
                onClick: () => navigate(`/workshop/orders/${orderId}`),
              },
            }
          : undefined,
      )
      close()
    } catch (error: unknown) {
      const found = getCustomerCandidates(error)
      if (found.length > 0) {
        setCandidates(found)
        setCustomerId(null)
        return
      }
      toast.error(getErrorMessage(error, t('bookingRequests.acceptFailed')))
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
