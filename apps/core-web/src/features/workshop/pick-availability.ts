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

/** Largest quantity bookable now: the open quantity capped by remaining minus Fehlmenge (AUT-2307). */
export function getPickableQuantity(openQuantity: number, entry: WorkshopPickAvailabilityLine | undefined): number {
  if (!entry) return openQuantity
  const remaining = Number(entry.remaining)
  const shortage = Number(entry.shortage)
  if (!Number.isFinite(remaining) || !Number.isFinite(shortage) || shortage <= 0) return openQuantity
  return Math.max(0, Math.min(openQuantity, remaining - shortage))
}
