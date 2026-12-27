export const MAX_LABEL_COPIES = 200

/** Labels preset after a goods receipt: one per booked unit, a started unit counts, at most the maximum. */
export function labelCopiesFor(quantity: number): number {
  return Math.min(MAX_LABEL_COPIES, Math.max(1, Math.ceil(quantity)))
}

export function parseLabelCopies(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null
  const copies = Number(text)
  return copies >= 1 && copies <= MAX_LABEL_COPIES ? copies : null
}
