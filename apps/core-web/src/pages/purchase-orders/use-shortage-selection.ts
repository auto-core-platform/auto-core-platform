import { useState } from 'react'
import type { PartsShortage } from '@/api/types'
import { storedUnitPriceText } from '@/lib/unit-price'
import { isCoveredByStock, isCoveredByTransfer, suggestedCost, type VendorChoice } from './shortage-groups'

export type ShortageSelection = ReturnType<typeof useShortageSelection>

/**
 * Ticks, unit costs and vendor choices of the queue, kept per line so they survive regrouping (AUT-2781), and the chosen draft per card.
 * `orderId`: the order the page was opened from, null when opened from the menu.
 */
export function useShortageSelection(orderId: string | null) {
  // Only the lines of that order start selected (AUT-4406), without those that free stock (AUT-2763) or an open transfer (AUT-3545) covers.
  // The user's own choice is kept per line: a refetch or a filter may change the default, never what the user ticked or unticked.
  const [choices, setChoices] = useState<Record<string, boolean>>({})
  const [costs, setCosts] = useState<Record<string, string>>({})
  const [lineVendors, setLineVendors] = useState<Record<string, VendorChoice>>({})

  const [makeVendors, setMakeVendors] = useState<Record<string, VendorChoice>>({})
  const [draftIds, setDraftIds] = useState<Record<string, string>>({})

  const startsSelected = (shortage: PartsShortage) => shortage.workshopOrderId === orderId && !isCoveredByStock(shortage) && !isCoveredByTransfer(shortage)
  const isSelected = (shortage: PartsShortage) => choices[shortage.workshopTaskLineItemId] ?? startsSelected(shortage)

  return {
    isSelected,
    // A typed price stays; only the suggestion follows the vendor (AUT-2782).
    costOf: (shortage: PartsShortage, vendorId: string) => costs[shortage.workshopTaskLineItemId] ?? storedUnitPriceText(suggestedCost(shortage, vendorId)),
    setCost: (shortage: PartsShortage, value: string) => setCosts((previous) => ({ ...previous, [shortage.workshopTaskLineItemId]: value })),
    toggle: (shortage: PartsShortage) => setChoices((previous) => ({ ...previous, [shortage.workshopTaskLineItemId]: !isSelected(shortage) })),
    setSelected: (shortages: PartsShortage[], selected: boolean) =>
      setChoices((previous) => ({ ...previous, ...Object.fromEntries(shortages.map((shortage) => [shortage.workshopTaskLineItemId, selected])) })),
    /** The vendor chosen for a card of the view by make. */
    makeVendor: (key: string): VendorChoice | undefined => makeVendors[key],
    setMakeVendor: (key: string, vendor: VendorChoice) => setMakeVendors((previous) => ({ ...previous, [key]: vendor })),
    /** The draft a card adds to; '' for a new order. */
    draftOf: (cardId: string) => draftIds[cardId] ?? '',
    setDraft: (cardId: string, draftId: string) => setDraftIds((previous) => ({ ...previous, [cardId]: draftId })),
    /** The vendor the user moved this line to; undefined while the proposal applies. */
    lineVendor: (shortage: PartsShortage): VendorChoice | undefined => lineVendors[shortage.workshopTaskLineItemId],
    movedVendors: Object.values(lineVendors),
    moveToVendor: (shortages: PartsShortage[], vendor: VendorChoice) =>
      setLineVendors((previous) => ({ ...previous, ...Object.fromEntries(shortages.map((shortage) => [shortage.workshopTaskLineItemId, vendor])) })),
  }
}
