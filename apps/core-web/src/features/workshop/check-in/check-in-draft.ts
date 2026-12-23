import type {
  CheckInDamageMarker,
  CheckInCondition,
  WorkshopCheckIn,
  UpdateWorkshopCheckInPayload,
} from '@/api/workshop-check-in'
import type { CheckInTyreSeason } from './check-in-zones'
import { CHECK_IN_TYRE_SEASONS } from './check-in-zones'

export type CheckInDraftSnapshot = {
  /** null = not captured yet (AUT-1815); the Annahme must fill both before completing. */
  odometer: number | null
  fuel_level: number | null
  items_left: string
  key_count: number
  warning_lights: string[]
  condition: CheckInCondition
  damage_markers: CheckInDamageMarker[]
}

function parseTyreSeason(value: unknown): CheckInTyreSeason {
  if (
    typeof value === 'string' &&
    (CHECK_IN_TYRE_SEASONS as readonly string[]).includes(value)
  ) {
    return value as CheckInTyreSeason
  }
  return 'UNKNOWN'
}

export function draftFromCheckIn(record: WorkshopCheckIn): CheckInDraftSnapshot {
  const raw = record.condition_json as Record<string, unknown>
  return {
    odometer: record.odometer,
    fuel_level: record.fuel_level,
    items_left: record.items_left ?? '',
    key_count: record.key_count ?? 0,
    warning_lights: record.warning_lights ?? [],
    condition: {
      tyre_season: parseTyreSeason(raw.tyre_season),
      exterior_notes: typeof raw.exterior_notes === 'string' ? raw.exterior_notes : '',
      interior_notes: typeof raw.interior_notes === 'string' ? raw.interior_notes : '',
    },
    damage_markers:
      (record.damage_markers_json as unknown as CheckInDamageMarker[]) ?? [],
  }
}

export type CheckInOrderPrefill = {
  odometer?: number | null
  fuel_level?: number | null
}

export function orderPrefillFrom(
  order: { odometer?: number | null; fuel_level?: number | null } | undefined,
): CheckInOrderPrefill | undefined {
  return order && { odometer: order.odometer, fuel_level: order.fuel_level }
}

/** Fills km/tank from the intake order when the draft has none (no double entry). */
export function applyOrderPrefill(
  draft: CheckInDraftSnapshot,
  prefill: CheckInOrderPrefill | undefined,
): CheckInDraftSnapshot {
  if (!prefill) return draft
  return {
    ...draft,
    odometer: draft.odometer ?? prefill.odometer ?? null,
    fuel_level: draft.fuel_level ?? prefill.fuel_level ?? null,
  }
}

export function buildUpdatePayload(
  revision: number,
  snapshot: CheckInDraftSnapshot,
): UpdateWorkshopCheckInPayload {
  return {
    expected_revision: revision,
    ...(snapshot.odometer !== null ? { odometer: snapshot.odometer } : {}),
    ...(snapshot.fuel_level !== null ? { fuel_level: snapshot.fuel_level } : {}),
    items_left: snapshot.items_left,
    key_count: snapshot.key_count,
    warning_lights: snapshot.warning_lights,
    condition: snapshot.condition,
    damage_markers: snapshot.damage_markers,
  }
}

export function hasVehicleValues(snapshot: CheckInDraftSnapshot): boolean {
  return snapshot.odometer !== null && snapshot.fuel_level !== null
}

export function snapshotsEqual(
  left: CheckInDraftSnapshot,
  right: CheckInDraftSnapshot,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export type CheckInVehicleValues = Pick<CheckInDraftSnapshot, 'odometer' | 'fuel_level'>

export function vehicleValuesOf(snapshot: CheckInVehicleValues): CheckInVehicleValues {
  return { odometer: snapshot.odometer, fuel_level: snapshot.fuel_level }
}

/**
 * Compares a newer server record with the open draft (AUT-3909: km and fuel can be corrected on the order).
 * `taken` holds the values the server changed that the draft may adopt. `conflict` is set when the user has
 * changed the same field to something else.
 */
export function reconcileVehicleValues({
  server,
  seen,
  draft,
  inFlight,
}: {
  server: CheckInVehicleValues
  /** What the server held when the draft last agreed with it. */
  seen: CheckInVehicleValues
  draft: CheckInVehicleValues
  /** The snapshot currently being saved: finding it on the server is our own write. */
  inFlight: CheckInVehicleValues | null
}): { taken: Partial<CheckInVehicleValues>; conflict: boolean } {
  const taken: Partial<CheckInVehicleValues> = {}
  let conflict = false
  for (const field of ['odometer', 'fuel_level'] as const) {
    const value = server[field]
    if (value === seen[field] || value === inFlight?.[field]) continue
    if (draft[field] === seen[field] || draft[field] === value) taken[field] = value
    else conflict = true
  }
  return { taken, conflict }
}
