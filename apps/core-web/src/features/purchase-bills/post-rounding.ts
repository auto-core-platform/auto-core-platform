/** AUT-3265: differences up to 5 cents are rounded to the total on the paper bill (same limit as the API). */
export function isRoundableDifference(difference: number | null): boolean {
  if (difference === null) return false
  const cents = Math.abs(Math.round(difference * 100))
  return cents > 0 && cents <= 5
}

/** What the post request says about the difference to the document total. */
export function billPostFlags(difference: number | null): {
  acknowledgeTotalDifference: boolean
  roundToDocumentTotal?: boolean
} {
  if (isRoundableDifference(difference)) return { acknowledgeTotalDifference: false, roundToDocumentTotal: true }
  return { acknowledgeTotalDifference: Boolean(difference) }
}

export type BillPostFlags = {
  acknowledgeTotalDifference: boolean
  roundToDocumentTotal?: boolean
  totalDifferenceReason?: string
}

/** AUT-4302: the same for a bill with an e-invoice; the kind of difference comes from the server. */
export function eInvoicePostFlags(kind: 'NONE' | 'ROUNDING' | 'REASON_REQUIRED', reason: string): BillPostFlags {
  if (kind === 'ROUNDING') return { acknowledgeTotalDifference: false, roundToDocumentTotal: true }
  if (kind === 'REASON_REQUIRED') return { acknowledgeTotalDifference: true, totalDifferenceReason: reason.trim() }
  return { acknowledgeTotalDifference: false }
}
