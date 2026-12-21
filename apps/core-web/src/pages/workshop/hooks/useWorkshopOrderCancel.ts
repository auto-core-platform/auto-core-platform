import { useCallback, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useLocations, type StorageLocation } from '@/api/locations'
import {
  useCancelWorkshopOrder,
  useWorkshopOrderCancelPreview,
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

/** Confirm-then-cancel state of the order page (AUT-2499, AUT-3124). A refusal of the server is shown as its message. */
export function useWorkshopOrderCancel(orderId: string, hasStagedParts = false) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  const [selectedLocations, setSelectedLocations] = useState<Record<string, string>>({})
  const { mutateAsync, isPending } = useCancelWorkshopOrder()

  const previewEnabled = open && hasStagedParts
  const previewQuery = useWorkshopOrderCancelPreview(orderId, previewEnabled)
  const locationsQuery = useLocations({ enabled: previewEnabled })

  const stagedParts: CancelWorkshopOrderPreviewItem[] = useMemo(
    () => previewQuery.data?.stagedParts ?? [],
    [previewQuery.data?.stagedParts],
  )

  const bins: StorageLocation[] = useMemo(
    () =>
      (locationsQuery.data ?? [])
        .filter((location) => location.type === 'bin' && location.is_active !== false)
        .sort((a, b) => a.code.localeCompare(b.code)),
    [locationsQuery.data],
  )

  const resolvedSelectedLocations = useMemo(() => {
    const merged: Record<string, string> = {}
    for (const part of stagedParts) {
      const chosen = selectedLocations[part.reservationId] ?? part.resolvedLocation?.id
      if (chosen) {
        merged[part.reservationId] = chosen
      }
    }
    return merged
  }, [selectedLocations, stagedParts])

  const request = useCallback(() => {
    setSelectedLocations({})
    setOpen(true)
  }, [])

  const close = useCallback(() => {
    setSelectedLocations({})
    setOpen(false)
  }, [])

  const setReturnLocation = useCallback((reservationId: string, locationId: string) => {
    setSelectedLocations((prev) => ({ ...prev, [reservationId]: locationId }))
  }, [])

  const confirm = useCallback(async () => {
    try {
      if (stagedParts.length > 0) {
        const returnLocations = stagedParts
          .map((part) => ({
            reservationId: part.reservationId,
            locationId: resolvedSelectedLocations[part.reservationId] ?? '',
          }))
          .filter((entry) => entry.locationId.length > 0)
        await mutateAsync({ id: orderId, returnLocations })
      } else {
        await mutateAsync(orderId)
      }
      toast.success(t('statusMenu.toast.cancelled'))
      setOpen(false)
      setSelectedLocations({})
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('statusMenu.toast.failed')))
    }
  }, [mutateAsync, orderId, resolvedSelectedLocations, stagedParts, t])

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
