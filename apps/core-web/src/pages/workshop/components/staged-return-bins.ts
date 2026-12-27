import type { CancelWorkshopOrderPreviewItem } from '@/api/workshop'

/** A staged part whose return bin is still to be chosen, once the preview is there. */
export function hasUnchosenBin(
  previewShown: boolean,
  stagedParts: CancelWorkshopOrderPreviewItem[],
  selectedLocations: Record<string, string>,
) {
  return previewShown && stagedParts.some((part) => !selectedLocations[part.reservationId])
}
