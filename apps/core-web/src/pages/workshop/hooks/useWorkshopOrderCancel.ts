import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import {
  useCancelWorkshopOrder,
  type CancelReason,
  type CancelWorkshopOrderInput,
  type CancelWorkshopOrderPreviewIssuedItem,
} from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { useIntakeUndoStatus } from '@/api/workshop-intake-undo'
import { isIntakeUndoOffered } from '@/features/workshop/intake-undo'
import { useOnOrderWish } from '@/features/part-cancellations/use-on-order-wish'
import { getErrorMessage } from '@/lib/error-utils'
import { useOrderReturnParts } from './useOrderReturnParts'
import { useReopenCancelled } from './useReopenCancelledOrder'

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

type ReturnParts = ReturnType<typeof useOrderReturnParts>

function buildCancelPayload(
  orderId: string,
  why: { reason: CancelReason; note?: string },
  parts: Pick<ReturnParts, 'stagedParts' | 'returnLocations' | 'issuedParts' | 'issuedReturns'>,
  notice: { customerMessage?: string } | null,
): CancelWorkshopOrderInput {
  const customer = notice ? { notifyCustomer: true, ...notice } : {}
  return {
    id: orderId,
    ...why,
    ...(parts.stagedParts.length > 0 ? { returnLocations: parts.returnLocations } : {}),
    ...(parts.issuedParts.length > 0 ? { issuedReturns: parts.issuedReturns } : {}),
    ...customer,
  }
}

function sameIssuedParts(shown: CancelWorkshopOrderPreviewIssuedItem[], current: CancelWorkshopOrderPreviewIssuedItem[]): boolean {
  if (shown.length !== current.length) return false
  const now = new Map(current.map((part) => [part.reservationId, part]))
  return shown.every((part) => {
    const other = now.get(part.reservationId)
    return other?.quantity === part.quantity && other.issueSource === part.issueSource
  })
}

/**
 * AUT-4826: the wish to the supplier goes out before the cancellation and cannot be taken back. So the issued parts
 * are read again first: when they changed, the server would refuse the cancellation.
 */
function useIssuedPartsCheck(parts: ReturnParts) {
  const [isChecking, setIsChecking] = useState(false)
  const findProblem = async () => {
    setIsChecking(true)
    const { data, isError } = await parts.previewQuery.refetch()
    setIsChecking(false)
    if (isError || !data) return 'statusMenu.toast.failed' as const
    return sameIssuedParts(parts.issuedParts, data.issuedParts ?? []) ? null : ('statusMenu.dialog.issuedChanged' as const)
  }
  return { isChecking, findProblem }
}

/** Preselected offer to email the customer; the advisor unticks it, for example when the customer called in. */
function useCancelCustomerNotice(offer: { email: string | null } | null | undefined) {
  const [checked, setChecked] = useState(true)
  const [message, setMessage] = useState('')
  const trimmed = message.trim()

  return {
    notice: offer
      ? { email: offer.email, checked, message, onCheckedChange: setChecked, onMessageChange: setMessage }
      : null,
    request: offer?.email && checked ? (trimmed ? { customerMessage: trimmed } : {}) : null,
    reset: () => {
      setChecked(true)
      setMessage('')
    },
  }
}

/** AUT-4028: why the order is cancelled; a no-show card already knows the reason. */
function useCancelReason(initial: CancelReason | null) {
  const [reason, setReason] = useState(initial)
  const [note, setNote] = useState('')
  const trimmed = note.trim()
  return {
    choice: { reason, note, onReasonChange: setReason, onNoteChange: setNote },
    why: reason ? { reason, ...(trimmed ? { note: trimmed } : {}) } : null,
    reset: () => {
      setReason(initial)
      setNote('')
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
  initialReason: CancelReason | null = null,
) {
  const { t } = useTranslation('workshop')
  const reason = useCancelReason(initialReason)
  const reopen = useReopenCancelled()
  const [open, setOpen] = useState(initiallyOpen)
  const { mutateAsync, isPending } = useCancelWorkshopOrder()
  // A double click arrives before the button re-renders as disabled.
  const submitting = useRef(false)

  const parts = useOrderReturnParts(orderId, open, hasStagedParts)
  const issuedCheck = useIssuedPartsCheck(parts)
  const customerNotice = useCancelCustomerNotice(parts.previewQuery.data?.customerNotice)
  const onOrder = useOnOrderWish({ workshopOrderId: orderId }, open)
  const keepAppointment = useKeepAppointment(orderId, open, accepted)

  const request = () => {
    parts.resetReturnLocations()
    customerNotice.reset()
    keepAppointment.reset()
    reason.reset()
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
    if (submitting.current || !reason.why) return
    submitting.current = true
    try {
      const payload = buildCancelPayload(orderId, reason.why, parts, customerNotice.request)
      const problem = onOrder.parts.length > 0 ? await issuedCheck.findProblem() : null
      if (problem) {
        toast.error(t(problem))
        return
      }
      // Before the cancellation: afterwards the parts no longer belong to the job.
      await onOrder.send(onOrder.parts)
      await mutateAsync(payload)
      toast.success(t(customerNotice.request ? 'statusMenu.toast.cancelledNotified' : 'statusMenu.toast.cancelled'), {
        action: { label: t('cancelUndo.undoShort'), onClick: () => void reopen(orderId) },
      })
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
    isCancelling: isPending || issuedCheck.isChecking,
    // The planner and the board can hold an older order than the preview.
    hasStagedParts: hasStagedParts || parts.stagedParts.length > 0,
    reason: reason.choice,
    losses: parts.previewQuery.data,
    keepAppointment: keepAppointment.choice,
    stagedParts: parts.stagedParts,
    bins: parts.bins,
    selectedLocations: parts.selectedLocations,
    setReturnLocation: parts.setReturnLocation,
    issued: {
      parts: parts.issuedParts,
      selectedLocations: parts.selectedIssuedLocations,
      onReturnLocationChange: parts.setIssuedReturnLocation,
    },
    customerNotice: customerNotice.notice,
    onOrder: { parts: onOrder.parts, wish: onOrder.wish, onWishChange: onOrder.setWish },
    isLoadingPreview: parts.isLoadingPreview,
    previewError: parts.previewError,
  }
}
