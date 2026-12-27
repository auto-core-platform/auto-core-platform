import { useState } from 'react'
import { formatQuantityInput } from '@/lib/format'
import type { RefillLine } from './refill-lines'
import type { VendorChoice } from './shortage-groups'

export type RefillSelection = ReturnType<typeof useRefillSelection>

/** Ticks, quantities and vendor choices of the refill list, per article so they survive regrouping. */
export function useRefillSelection() {
  const [unticked, setUnticked] = useState<Record<string, boolean>>({})
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [lineVendors, setLineVendors] = useState<Record<string, VendorChoice>>({})

  return {
    isSelected: (line: RefillLine) => !unticked[line.catalogItemId],
    toggle: (line: RefillLine) => setUnticked((previous) => ({ ...previous, [line.catalogItemId]: !previous[line.catalogItemId] })),
    /** The proposed quantity until the user types another one. */
    quantityOf: (line: RefillLine) => quantities[line.catalogItemId] ?? formatQuantityInput(line.quantity),
    setQuantity: (line: RefillLine, value: string) => setQuantities((previous) => ({ ...previous, [line.catalogItemId]: value })),
    lineVendor: (line: RefillLine): VendorChoice | undefined => lineVendors[line.catalogItemId],
    movedVendors: Object.values(lineVendors),
    moveToVendor: (lines: RefillLine[], vendor: VendorChoice) =>
      setLineVendors((previous) => ({ ...previous, ...Object.fromEntries(lines.map((line) => [line.catalogItemId, vendor])) })),
  }
}
