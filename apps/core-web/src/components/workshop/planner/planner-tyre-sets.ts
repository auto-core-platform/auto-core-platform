import type { PlannerBooking } from '@/api/workshop'

export type PlannerTyreSet = NonNullable<PlannerBooking['tyreSets']>[number]

/** Sets in storage on a vehicle, the one for the planned date's season first. */
export function orderTyreSetsForDate(
  sets: readonly PlannerTyreSet[],
  plannedAt: string,
): PlannerTyreSet[] {
  const month = new Date(plannedAt).getUTCMonth()
  const season = month >= 3 && month <= 8 ? 'SUMMER' : 'WINTER'
  const rank = (set: PlannerTyreSet) =>
    set.season === season ? 0 : set.season === 'ALL_SEASON' ? 1 : 2
  return [...sets].sort((a, b) => rank(a) - rank(b))
}

export function tyreSetShelf(set: PlannerTyreSet): string | null {
  return [set.locationCode, set.binLabel].filter(Boolean).join(' · ') || null
}
