import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import {
  useCancelWorkshopOrder,
  type CancelWorkshopOrderInput,
} from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { useIntakeUndoStatus } from '@/api/workshop-intake-undo'
import { isIntakeUndoOffered } from '@/features/workshop/intake-undo'
import { useOnOrderWish } from '@/features/part-cancellations/use-on-order-wish'
import { getErrorMessage } from '@/lib/error-utils'
import { useOrderReturnParts } from './useOrderReturnParts'

export function hasOrderStagedParts(order: Pick<WorkshopOrder, 'tasks'>): boolean {
  return Boolean(
    order.tasks?.some((task) =>
      task.lineItems?.some(
        (line) =>
          line.type === 'PART' &&
          (line.partExecutionStatus === 'STAGED' || (line.pickedQty ?? 0) > 0),
      ),
    ),
  )
}

function buildCancelPayload(
  orderId: string,
  returnLocations: Array<{ reservationId: string; locationId: string }>,
  hasParts: boolean,
  notice: { customerMessage?: string } | null,
): CancelWorkshopOrderInput {
  const customer = notice ? { notifyCustomer: true, ...notice } : {}
  if (!hasParts) return notice ? { id: orderId, ...customer } : orderId
  return { id: orderId, returnLocations, ...customer }
}

/** Preselected offer to email the customer; the advisor unticks it, for example when the customer called in. */
function useCancelCustomerNotice(email: string | undefined) {
  const [checked, setChecked] = useState(true)
  const [message, setMessage] = useState('')
  const trimmed = message.trim()

  return {
    notice: email
      ? { email, checked, message, onCheckedChange: setChecked, onMessageChange: setMessage }
      : null,
    request: email && checked ? (trimmed ? { customerMessage: trimmed } : {}) : null,
    reset: () => {
      setChecked(true)
      setMessage('')
    },
  }
}

type AcceptedAppointment = {
  order: { status: string; intakeUndoOffered?: boolean }
  run: () => Promise<boolean>
}

/** AUT-3915: cancelling an accepted appointment asks whether the appointment stays; staying is preselected. */
function useKeepAppointment(orderId: string, open: boolean, accepted?: AcceptedAppointment) {
  const [checked, setChecked] = useState(true)
  const offered = open && accepted?.order.status === 'INTAKE' && isIntakeUndoOffered(accepted.order)
  const status = useIntakeUndoStatus(orderId, offered)
  const keepable = offered && status.data?.available === true && status.data.block === null
  return {
    choice: keepable ? { checked, onChange: setChecked } : null,
    reset: () => setChecked(true),
    run: keepable && checked ? accepted.run : null,
  }
}

/** Confirm-then-cancel state of the order page (AUT-2499, AUT-3124). A refusal of the server is shown as its message. */
export function useWorkshopOrderCancel(
  orderId: string,
  hasStagedParts = false,
  initiallyOpen = false,
  accepted?: AcceptedAppointment,
) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(initiallyOpen)
  const { mutateAsync, isPending } = useCancelWorkshopOrder()
  // A double click arrives before the button re-renders as disabled.
  const submitting = useRef(false)

  const parts = useOrderReturnParts(orderId, open, hasStagedParts)
  const customerNotice = useCancelCustomerNotice(parts.previewQuery.data?.customerNotice?.email)
  const onOrder = useOnOrderWish({ workshopOrderId: orderId }, open)
  const keepAppointment = useKeepAppointment(orderId, open, accepted)

  const request = () => {
    parts.resetReturnLocations()
    customerNotice.reset()
    keepAppointment.reset()
    setOpen(true)
  }

  const close = () => {
    parts.resetReturnLocations()
    setOpen(false)
  }

  const confirm = async () => {
    if (keepAppointment.run) {
      close()
      await keepAppointment.run()
      return
    }
    if (submitting.current) return
    submitting.current = true
    try {
      const payload = buildCancelPayload(orderId, parts.returnLocations, parts.stagedParts.length > 0, customerNotice.request)
      // Before the cancellation: afterwards the parts no longer belong to the job.
      await onOrder.send(onOrder.parts)
      await mutateAsync(payload)
      toast.success(t(customerNotice.request ? 'statusMenu.toast.cancelledNotified' : 'statusMenu.toast.cancelled'))
      close()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('statusMenu.toast.failed')))
      // The appointment may have passed meanwhile: reload so the offer matches what the server accepts.
      void parts.previewQuery.refetch()
    } finally {
      submitting.current = false
    }
  }

  return {
    open,
    request,
    close,
    confirm,
    isCancelling: isPending,
    hasStagedParts,
    keepAppointment: keepAppointment.choice,
    stagedParts: parts.stagedParts,
    bins: parts.bins,
    selectedLocations: parts.selectedLocations,
    setReturnLocation: parts.setReturnLocation,
    customerNotice: customerNotice.notice,
    onOrder: { parts: onOrder.parts, wish: onOrder.wish, onWishChange: onOrder.setWish },
    isLoadingPreview: parts.isLoadingPreview,
    previewError: parts.previewError,
  }
}
