export type PlannerBayLike = { id: string; name: string; isActive?: boolean }

/** AUT-2136: a deactivated bay that still carries orders is marked, not hidden. */
export function plannerBayLabel(bay: PlannerBayLike, inactiveLabel: string): string {
  return bay.isActive === false ? `${bay.name} (${inactiveLabel})` : bay.name
}

/** Bays that can take new bookings (inactive ones only exist to keep their orders visible). */
export function bookablePlannerBays<T extends PlannerBayLike>(bays: T[]): T[] {
  return bays.filter((bay) => bay.isActive !== false)
}
