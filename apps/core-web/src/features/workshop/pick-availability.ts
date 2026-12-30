import type { WorkshopPickAvailabilityLine } from '@/api/workshop'

export type PickLineReason = 'noStock' | 'partialStock'

/** Why a line cannot be picked in full; null when stock or reservation covers it. */
export function getPickLineReason(entry: WorkshopPickAvailabilityLine | undefined): PickLineReason | null {
  if (!entry || !(Number(entry.shortage) > 0)) return null
  return Number(entry.available) > 0 || Number(entry.reserved) > 0 ? 'partialStock' : 'noStock'
}

/** "Lager · Fach" label of the source bin, or null without a location. */
export function formatPickLocation(location: WorkshopPickAvailabilityLine['location'] | undefined): string | null {
  if (!location) return null
  return location.parentName ? `${location.parentName} · ${location.name}` : location.name
}

/** Walking order: by source bin label; lines without a bin go last. Stable otherwise. */
export function sortLinesByLocation<T extends { workshopTaskLineItemId: string }>(
  lines: readonly T[],
  availability: ReadonlyMap<string, WorkshopPickAvailabilityLine>,
): T[] {
  const key = (line: T) => formatPickLocation(availability.get(line.workshopTaskLineItemId)?.location)
  return [...lines].sort((left, right) => {
    const a = key(left)
    const b = key(right)
    if (a === b) return 0
    if (a === null) return 1
    if (b === null) return -1
    return a.localeCompare(b, undefined, { numeric: true })
  })
}

/** Quantity bound to a requisition or purchase order; the backend refuses to pick it (AUT-2762). */
export function getOrderedQuantity(entry: WorkshopPickAvailabilityLine | undefined): number {
  const ordered = Number(entry?.ordered)
  return Number.isFinite(ordered) && ordered > 0 ? ordered : 0
}

/** The bound quantity split into "Bedarf gemeldet" (nothing sent to the supplier) and "Bestellt" (AUT-4112). */
export function splitOrderedQuantity(entry: WorkshopPickAvailabilityLine | undefined) {
  const bound = getOrderedQuantity(entry)
  const requested = Math.min(bound, Number(entry?.requested) || 0)
  return { requested, onOrder: Math.round((bound - requested) * 1000) / 1000 }
}

/** "Aus Lager nehmen" is offered when a releasable part of the line is ordered while free stock exists. */
export function canTakeFromStock(entry: WorkshopPickAvailabilityLine | undefined): boolean {
  return Number(entry?.releasable) > 0 && Number(entry?.available) > 0
}

/**
 * Largest quantity bookable now: the open quantity capped by remaining minus Fehlmenge (AUT-2307) and minus the
 * ordered quantity (AUT-2762), so "Offen" matches what the backend accepts.
 */
export function getPickableQuantity(openQuantity: number, entry: WorkshopPickAvailabilityLine | undefined): number {
  if (!entry) return openQuantity
  const remaining = Number(entry.remaining)
  const shortage = Number(entry.shortage)
  if (!Number.isFinite(remaining) || !Number.isFinite(shortage)) return openQuantity
  const ordered = getOrderedQuantity(entry)
  if (shortage <= 0 && ordered <= 0) return openQuantity
  return Math.max(0, Math.min(openQuantity, remaining - shortage - ordered))
}
