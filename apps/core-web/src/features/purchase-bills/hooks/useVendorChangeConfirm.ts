import { useState } from 'react'

/** Switching the vendor of a bill with lines needs a confirmation (the lines are cleared); the dialog reads `pendingVendorId`. */
export function useVendorChangeConfirm(currentVendorId: string, lineCount: number, apply: (vendorId: string) => void) {
  const [pendingVendorId, setPendingVendorId] = useState<string | null>(null)

  const handleVendorChange = (nextVendorId: string) => {
    if (nextVendorId === currentVendorId) return
    if (lineCount > 0) setPendingVendorId(nextVendorId)
    else apply(nextVendorId)
  }

  const confirmVendorChange = () => {
    if (pendingVendorId) apply(pendingVendorId)
    setPendingVendorId(null)
  }

  return { pendingVendorId, handleVendorChange, confirmVendorChange, cancelVendorChange: () => setPendingVendorId(null) }
}
