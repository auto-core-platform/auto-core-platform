import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAcceptBookingRequest, type AcceptBookingRequestPayload } from '@/api/online-booking'
import { getErrorMessage } from '@/lib/error-utils'
import { withSlot, type RescheduleSlot } from './reschedule-slot'

/**
 * State of the accept dialog: plain accept or accept with another slot (AUT-1887),; the customer and vehicle choice lives in the dialog.
 * Every open starts clean, so a request never inherits another request's candidates, customer or slot.
 */
export function useAcceptFlow() {
  const { t } = useTranslation('workshop')
  const accept = useAcceptBookingRequest()
  const [acceptId, setAcceptId] = useState<string | null>(null)
  const [reschedule, setReschedule] = useState(false)
  const [slot, setSlot] = useState<RescheduleSlot | null>(null)

  const open = (id: string, withSlot: boolean) => {
    setSlot(null)
    setReschedule(withSlot)
    setAcceptId(id)
  }
  const close = () => {
    setAcceptId(null)
    setReschedule(false)
    setSlot(null)
  }
  // The dialog sends the chosen customer and vehicle; the slot is added when another one was picked.
  const confirm = async (selection: AcceptBookingRequestPayload) => {
    if (!acceptId) return
    try {
      await accept.mutateAsync({ id: acceptId, data: withSlot(selection, slot) })
      toast.success(t('bookingRequests.accepted'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('bookingRequests.acceptFailed')))
    } finally {
      close()
    }
  }

  return {
    acceptId,
    reschedule,
    slot,
    pending: accept.isPending,
    setSlot,
    openAccept: (id: string) => open(id, false),
    openReschedule: (id: string) => open(id, true),
    close,
    confirm,
  }
}
