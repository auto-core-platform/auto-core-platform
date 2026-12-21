import { useMemo, useState } from 'react'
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
): CancelWorkshopOrderInput {
  if (stagedParts.length === 0) return orderId
  const returnLocations = stagedParts.flatMap((part) => {
    const locationId = selectedLocations[part.reservationId]
    return locationId ? [{ reservationId: part.reservationId, locationId }] : []
  })
  return { id: orderId, returnLocations }
}

/** Confirm-then-cancel state of the order page (AUT-2499, AUT-3124). A refusal of the server is shown as its message. */
export function useWorkshopOrderCancel(orderId: string, hasStagedParts = false) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  const [selectedLocations, setSelectedLocations] = useState<Record<string, string>>({})
  const { mutateAsync, isPending } = useCancelWorkshopOrder()

  const previewEnabled = open && hasStagedParts
  const previewQuery = useWorkshopOrderCancelPreview(orderId, previewEnabled)
  const locationsQuery = useLocations({ enabled: previewEnabled })

  const stagedParts = previewQuery.data?.stagedParts ?? EMPTY_STAGED_PARTS
  const bins = useMemo(() => getActiveBins(locationsQuery.data), [locationsQuery.data])
  const resolvedSelectedLocations = mergeSelectedLocations(stagedParts, selectedLocations)

  const request = () => {
    setSelectedLocations({})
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
    try {
      const payload = buildCancelPayload(orderId, stagedParts, resolvedSelectedLocations)
      await mutateAsync(payload)
      toast.success(t('statusMenu.toast.cancelled'))
      setOpen(false)
      setSelectedLocations({})
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('statusMenu.toast.failed')))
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
    isLoadingPreview: previewEnabled && (previewQuery.isLoading || locationsQuery.isLoading),
    previewError: previewEnabled && previewQuery.isError,
  }
}
