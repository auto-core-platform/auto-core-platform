import type { CancelWorkshopOrderPreviewItem } from '@/api/workshop'

/** Chosen instead of a bin: a part issued before the cutover does not come back (AUT-4826). */
export const STAYS_ISSUED = 'STAYS_ISSUED'

/** A staged or issued part whose return bin is still to be chosen, once the preview is there. */
export function hasUnchosenBin(
  previewShown: boolean,
  parts: CancelWorkshopOrderPreviewItem[],
  selectedLocations: Record<string, string>,
) {
  return previewShown && parts.some((part) => !selectedLocations[part.reservationId])
}
