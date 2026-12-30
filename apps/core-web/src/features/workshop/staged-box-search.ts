import type { WorkshopStagedBox } from '@/api/workshop'

/** Search of "Bereitgelegt": box (code or name), order number or mechanic. */
export function filterStagedBoxes(boxes: WorkshopStagedBox[], search: string): WorkshopStagedBox[] {
  const term = search.trim().toLowerCase()
  if (!term) return boxes
  return boxes.filter((box) =>
    [box.toteCode, box.toteName, box.orderNumber, box.mechanicName ?? ''].some((value) =>
      value.toLowerCase().includes(term),
    ),
  )
}
