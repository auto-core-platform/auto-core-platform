import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useLocations, type StorageLocation } from '@/api/locations'
import {
  useCancelWorkshopOrder,
  useWorkshopOrderCancelPreview,
  type CancelWorkshopOrderInput,
  type CancelWorkshopOrderPreviewItem,
} from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { useOnOrderWish } from '@/features/part-cancellations/use-on-order-wish'
import { getErrorMessage } from '@/lib/error-utils'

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

const EMPTY_STAGED_PARTS: CancelWorkshopOrderPreviewItem[] = []

function isActiveBin(location: StorageLocation): boolean {
  return location.type === 'bin' && location.is_active !== false
}

function getActiveBins(locations: StorageLocation[] | undefined): StorageLocation[] {
  if (!locations) return []
  return locations.filter(isActiveBin).sort((a, b) => a.code.localeCompare(b.code))
}

function mergeSelectedLocations(
  stagedParts: CancelWorkshopOrderPreviewItem[],
  selectedLocations: Record<string, string>,
): Record<string, string> {
  const merged: Record<string, string> = {}
  for (const part of stagedParts) {
    const chosen = selectedLocations[part.reservationId] ?? part.resolvedLocation?.id
    if (chosen) {
      merged[part.reservationId] = chosen
    }
  }
  return merged
}

function buildCancelPayload(
  orderId: string,
  stagedParts: CancelWorkshopOrderPreviewItem[],
  selectedLocations: Record<string, string>,
  notice: { customerMessage?: string } | null,
): CancelWorkshopOrderInput {
  const customer = notice ? { notifyCustomer: true, ...notice } : {}
  if (stagedParts.length === 0) return notice ? { id: orderId, ...customer } : orderId
  const returnLocations = stagedParts.flatMap((part) => {
    const locationId = selectedLocations[part.reservationId]
    return locationId ? [{ reservationId: part.reservationId, locationId }] : []
  })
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

function previewStatus(
  open: boolean,
  query: ReturnType<typeof useWorkshopOrderCancelPreview>,
  loadingLocations: boolean,
) {
  return {
    isLoadingPreview: open && (query.isLoading || loadingLocations),
    previewError: open && query.isError && !query.data,
  }
}

/** Confirm-then-cancel state of the order page (AUT-2499, AUT-3124). A refusal of the server is shown as its message. */
export function useWorkshopOrderCancel(orderId: string, hasStagedParts = false) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  const [selectedLocations, setSelectedLocations] = useState<Record<string, string>>({})
  const { mutateAsync, isPending } = useCancelWorkshopOrder()
  // A double click arrives before the button re-renders as disabled.
  const submitting = useRef(false)

  const previewQuery = useWorkshopOrderCancelPreview(orderId, open)
  const locationsEnabled = open && hasStagedParts
  const locationsQuery = useLocations({ enabled: locationsEnabled })
  const customerNotice = useCancelCustomerNotice(previewQuery.data?.customerNotice?.email)

  const onOrder = useOnOrderWish({ workshopOrderId: orderId }, open)
  const stagedParts = previewQuery.data?.stagedParts ?? EMPTY_STAGED_PARTS
  const bins = useMemo(() => getActiveBins(locationsQuery.data), [locationsQuery.data])
  const resolvedSelectedLocations = mergeSelectedLocations(stagedParts, selectedLocations)

  const request = () => {
    setSelectedLocations({})
    customerNotice.reset()
    setOpen(true)
  }

  const close = () => {
    setSelectedLocations({})
    setOpen(false)
  }

  const setReturnLocation = (reservationId: string, locationId: string) => {
    setSelectedLocations((prev) => ({ ...prev, [reservationId]: locationId }))
  }

  const confirm = async () => {
    if (submitting.current) return
    submitting.current = true
    try {
      const payload = buildCancelPayload(orderId, stagedParts, resolvedSelectedLocations, customerNotice.request)
      // Before the cancellation: afterwards the parts no longer belong to the job.
      await onOrder.send(onOrder.parts)
      await mutateAsync(payload)
      toast.success(t(customerNotice.request ? 'statusMenu.toast.cancelledNotified' : 'statusMenu.toast.cancelled'))
      setOpen(false)
      setSelectedLocations({})
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('statusMenu.toast.failed')))
      // The appointment may have passed meanwhile: reload so the offer matches what the server accepts.
      void previewQuery.refetch()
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
    stagedParts,
    bins,
    selectedLocations: resolvedSelectedLocations,
    setReturnLocation,
    customerNotice: customerNotice.notice,
    onOrder: { parts: onOrder.parts, wish: onOrder.wish, onWishChange: onOrder.setWish },
    ...previewStatus(open, previewQuery, locationsEnabled && locationsQuery.isLoading),
  }
}
