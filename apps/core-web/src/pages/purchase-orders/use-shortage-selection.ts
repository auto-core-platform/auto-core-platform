import { useState } from 'react'
import type { PartsShortage } from '@/api/types'
import { isCoveredByStock, isCoveredByTransfer } from './shortage-groups'

export type ShortageSelection = ReturnType<typeof useShortageSelection>

/** Ticks, unit costs and vendor choices of the queue, kept per line so they survive regrouping (AUT-2781). */
export function useShortageSelection() {
  // Lines that free stock (AUT-2763) or an open transfer (AUT-3545) already covers start unselected, so nothing is bought twice.
  // The user's own choice is kept per line: a refetch may change the default, never what the user ticked or unticked.
  const [choices, setChoices] = useState<Record<string, boolean>>({})
  const [costs, setCosts] = useState<Record<string, string>>({})
  const [lineVendors, setLineVendors] = useState<Record<string, string>>({})

  const isSelected = (shortage: PartsShortage) => choices[shortage.workshopTaskLineItemId] ?? !(isCoveredByStock(shortage) || isCoveredByTransfer(shortage))

  return {
    isSelected,
    costOf: (shortage: PartsShortage) => costs[shortage.workshopTaskLineItemId] ?? shortage.suggestedUnitCost ?? '',
    setCost: (shortage: PartsShortage, value: string) => setCosts((previous) => ({ ...previous, [shortage.workshopTaskLineItemId]: value })),
    toggle: (shortage: PartsShortage) => setChoices((previous) => ({ ...previous, [shortage.workshopTaskLineItemId]: !isSelected(shortage) })),
    /** The vendor the user moved this line to; undefined while the proposal applies. */
    lineVendor: (shortage: PartsShortage): string | undefined => lineVendors[shortage.workshopTaskLineItemId],
    moveToVendor: (shortages: PartsShortage[], vendorId: string) =>
      setLineVendors((previous) => ({ ...previous, ...Object.fromEntries(shortages.map((shortage) => [shortage.workshopTaskLineItemId, vendorId])) })),
  }
}
