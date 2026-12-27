import { useMemo, useState } from 'react'
import { useLocations, type StorageLocation } from '@/api/locations'
import { useWorkshopOrderCancelPreview, type CancelWorkshopOrderPreviewItem } from '@/api/workshop'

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

/** The staged parts of an order and the bin each goes back to when the order is cancelled or stopped. */
export function useOrderReturnParts(orderId: string, open: boolean, hasStagedParts: boolean) {
  const [selectedLocations, setSelectedLocations] = useState<Record<string, string>>({})
  const previewQuery = useWorkshopOrderCancelPreview(orderId, open)
  const locationsEnabled = open && hasStagedParts
  const locationsQuery = useLocations({ enabled: locationsEnabled })
  const stagedParts = previewQuery.data?.stagedParts ?? EMPTY_STAGED_PARTS
  const bins = useMemo(() => getActiveBins(locationsQuery.data), [locationsQuery.data])
  const resolvedSelectedLocations = mergeSelectedLocations(stagedParts, selectedLocations)

  return {
    previewQuery,
    stagedParts,
    bins,
    selectedLocations: resolvedSelectedLocations,
    returnLocations: stagedParts.flatMap((part) => {
      const locationId = resolvedSelectedLocations[part.reservationId]
      return locationId ? [{ reservationId: part.reservationId, locationId }] : []
    }),
    setReturnLocation: (reservationId: string, locationId: string) => {
      setSelectedLocations((prev) => ({ ...prev, [reservationId]: locationId }))
    },
    resetReturnLocations: () => setSelectedLocations({}),
    isLoadingPreview: open && (previewQuery.isLoading || (locationsEnabled && locationsQuery.isLoading)),
    previewError: open && previewQuery.isError && !previewQuery.data,
  }
}
