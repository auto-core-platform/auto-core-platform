import { useMemo, useState } from 'react'
import { useLocations, type StorageLocation } from '@/api/locations'
import {
  useWorkshopOrderCancelPreview,
  type CancelWorkshopOrderIssuedReturn,
  type CancelWorkshopOrderPreviewIssuedItem,
  type CancelWorkshopOrderPreviewItem,
} from '@/api/workshop'
import { STAYS_ISSUED } from '../components/staged-return-bins'

const EMPTY_STAGED_PARTS: CancelWorkshopOrderPreviewItem[] = []
const EMPTY_ISSUED_PARTS: CancelWorkshopOrderPreviewIssuedItem[] = []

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

/** Only a part issued before the cutover may stay issued, and only when the user says so: nothing is preselected for it. */
function resolveIssuedChoice(part: CancelWorkshopOrderPreviewIssuedItem, chosen: string | undefined): string | undefined {
  if (part.issueSource === 'BEFORE_CUTOVER') return chosen
  return chosen && chosen !== STAYS_ISSUED ? chosen : part.resolvedLocation?.id
}

function mergeIssuedChoices(
  issuedParts: CancelWorkshopOrderPreviewIssuedItem[],
  chosen: Record<string, string>,
): Record<string, string> {
  const merged: Record<string, string> = {}
  for (const part of issuedParts) {
    const choice = resolveIssuedChoice(part, chosen[part.reservationId])
    if (choice) merged[part.reservationId] = choice
  }
  return merged
}

function toIssuedReturns(
  issuedParts: CancelWorkshopOrderPreviewIssuedItem[],
  choices: Record<string, string>,
): CancelWorkshopOrderIssuedReturn[] {
  return issuedParts.flatMap(({ reservationId, quantity }) => {
    const choice = choices[reservationId]
    if (!choice) return []
    return [{ reservationId, quantity, ...(choice === STAYS_ISSUED ? { staysIssued: true as const } : { locationId: choice }) }]
  })
}

/**
 * The staged and issued parts of an order and the bin each goes back to when the order is cancelled; stopping work
 * uses the staged ones only. One reservation can be in both lists, so each has its own choices.
 */
export function useOrderReturnParts(orderId: string, open: boolean, hasStagedParts: boolean) {
  const [selectedLocations, setSelectedLocations] = useState<Record<string, string>>({})
  const [chosenIssued, setChosenIssued] = useState<Record<string, string>>({})
  const previewQuery = useWorkshopOrderCancelPreview(orderId, open)
  const stagedParts = previewQuery.data?.stagedParts ?? EMPTY_STAGED_PARTS
  const issuedParts = previewQuery.data?.issuedParts ?? EMPTY_ISSUED_PARTS
  const locationsEnabled = open && (hasStagedParts || stagedParts.length > 0 || issuedParts.length > 0)
  const locationsQuery = useLocations({ enabled: locationsEnabled })
  const bins = useMemo(() => getActiveBins(locationsQuery.data), [locationsQuery.data])
  const resolvedSelectedLocations = mergeSelectedLocations(stagedParts, selectedLocations)
  const selectedIssuedLocations = mergeIssuedChoices(issuedParts, chosenIssued)

  return {
    previewQuery,
    stagedParts,
    issuedParts,
    bins,
    selectedLocations: resolvedSelectedLocations,
    returnLocations: stagedParts.flatMap((part) => {
      const locationId = resolvedSelectedLocations[part.reservationId]
      return locationId ? [{ reservationId: part.reservationId, locationId }] : []
    }),
    setReturnLocation: (reservationId: string, locationId: string) => {
      setSelectedLocations((prev) => ({ ...prev, [reservationId]: locationId }))
    },
    selectedIssuedLocations,
    issuedReturns: toIssuedReturns(issuedParts, selectedIssuedLocations),
    setIssuedReturnLocation: (reservationId: string, choice: string) => {
      setChosenIssued((prev) => ({ ...prev, [reservationId]: choice }))
    },
    resetReturnLocations: () => {
      setSelectedLocations({})
      setChosenIssued({})
    },
    isLoadingPreview: open && (previewQuery.isLoading || (locationsEnabled && locationsQuery.isLoading)),
    previewError: open && previewQuery.isError && !previewQuery.data,
  }
}
