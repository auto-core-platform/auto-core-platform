import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  getCustomerCandidates,
  useAcceptBookingRequest,
  useRejectBookingRequest,
  type BookingCustomerCandidate,
  type BookingRequestItem,
  type BookingRequestRejectReason,
} from '@/api/online-booking'
import { getErrorMessage } from '@/lib/error-utils'

async function runDecision(
  target: BookingRequestItem | undefined,
  mutate: (id: string) => Promise<unknown>,
  messages: { ok: string; failed: string; done: () => void },
) {
  if (!target) return
  try {
    await mutate(target.id)
    toast.success(messages.ok)
  } catch (error: unknown) {
    toast.error(getErrorMessage(error, messages.failed))
  } finally {
    messages.done()
  }
}

async function runAccept(
  target: BookingRequestItem | undefined,
  customerId: string | null,
  mutate: (payload: { id: string; data?: { customerId: string } }) => Promise<unknown>,
  messages: { ok: string; failed: string; done: () => void; pick: (found: BookingCustomerCandidate[]) => void },
) {
  if (!target) return
  try {
    await mutate(customerId ? { id: target.id, data: { customerId } } : { id: target.id })
    toast.success(messages.ok)
    messages.done()
  } catch (error: unknown) {
    const found = getCustomerCandidates(error)
    if (found.length > 0) return messages.pick(found)
    toast.error(getErrorMessage(error, messages.failed))
    messages.done()
  }
}

/** Accept and reject dialog state of the booking request page, with the handlers the registry actions call. */
export function useBookingRequestDecisions(items: BookingRequestItem[]) {
  const { t } = useTranslation('workshop')
  const accept = useAcceptBookingRequest()
  const reject = useRejectBookingRequest()
  const [acceptId, setAcceptId] = useState<string | null>(null)
  const [candidates, setCandidates] = useState<BookingCustomerCandidate[]>([])
  const [customerId, setCustomerId] = useState<string | null>(null)
  const [rejectId, setRejectId] = useState<string | null>(null)
  const [reason, setReason] = useState<BookingRequestRejectReason>('NO_CAPACITY')

  const closeAccept = () => {
    setAcceptId(null)
    setCandidates([])
    setCustomerId(null)
  }
  const acceptTarget = items.find((item) => item.id === acceptId)
  const rejectTarget = items.find((item) => item.id === rejectId)

  return {
    pageHandlers: {
      // Picker state belongs to one request: a new accept never inherits another request's candidates or choice.
      accept: (id: string) => {
        setCandidates([])
        setCustomerId(null)
        setAcceptId(id)
      },
      reject: (id: string) => {
        setReason('NO_CAPACITY')
        setRejectId(id)
      },
    },
    acceptDialog: {
      target: acceptTarget,
      pending: accept.isPending,
      candidates,
      selectedId: customerId,
      onSelect: setCustomerId,
      onCancel: closeAccept,
      // A 409 with candidates keeps the dialog open so staff pick the customer; the next accept sends `customerId`.
      onConfirm: () =>
        void runAccept(acceptTarget, customerId, (payload) => accept.mutateAsync(payload), {
          ok: t('bookingRequests.accepted'),
          failed: t('bookingRequests.acceptFailed'),
          done: closeAccept,
          pick: (found) => {
            setCandidates(found)
            setCustomerId(null)
          },
        }),
    },
    rejectDialog: {
      target: rejectTarget,
      pending: reject.isPending,
      reason,
      onReason: setReason,
      onCancel: () => setRejectId(null),
      onConfirm: () =>
        void runDecision(rejectTarget, (id) => reject.mutateAsync({ id, reason }), {
          ok: t('bookingRequests.rejected'),
          failed: t('bookingRequests.rejectFailed'),
          done: () => setRejectId(null),
        }),
    },
  }
}
