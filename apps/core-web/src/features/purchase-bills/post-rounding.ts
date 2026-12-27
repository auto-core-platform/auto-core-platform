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
