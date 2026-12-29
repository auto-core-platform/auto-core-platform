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
  /** AUT-3912: "not readable" stands in for the number; only true while that is null. */
  odometer_unreadable?: boolean
  fuel_level_unreadable?: boolean
  items_left: string
  key_count: number
  /** AUT-4041: '' = not set; missing in drafts stored before it existed. */
  key_tag?: string
  warning_lights: string[]
  condition: CheckInCondition
  damage_markers: CheckInDamageMarker[]
}

/** A change to the draft; a function sees the latest draft (undo, photo removal) and returns `null` for none. */
export type CheckInDraftPatch =
  | Partial<CheckInDraftSnapshot>
  | ((current: CheckInDraftSnapshot) => Partial<CheckInDraftSnapshot> | null)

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
    odometer_unreadable: record.odometer_unreadable === true && record.odometer === null,
    fuel_level_unreadable: record.fuel_level_unreadable === true && record.fuel_level === null,
    items_left: record.items_left ?? '',
    key_count: record.key_count ?? 0,
    key_tag: record.key_tag ?? '',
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
    odometer: draft.odometer_unreadable ? null : (draft.odometer ?? prefill.odometer ?? null),
    fuel_level: draft.fuel_level_unreadable ? null : (draft.fuel_level ?? prefill.fuel_level ?? null),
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
    odometer_unreadable: snapshot.odometer_unreadable,
    fuel_level_unreadable: snapshot.fuel_level_unreadable,
    items_left: snapshot.items_left,
    key_count: snapshot.key_count,
    key_tag: snapshot.key_tag,
    warning_lights: snapshot.warning_lights,
    condition: snapshot.condition,
    damage_markers: snapshot.damage_markers,
  }
}

/** Marker links to photos the server does not have yet are left out; the same object when there are none. */
export function withoutMedia(snapshot: CheckInDraftSnapshot, mediaIds: string[]): CheckInDraftSnapshot {
  const missing = new Set(mediaIds)
  if (!snapshot.damage_markers.some((marker) => marker.media_ids?.some((id) => missing.has(id)))) return snapshot
  return {
    ...snapshot,
    damage_markers: snapshot.damage_markers.map((marker) => ({
      ...marker,
      media_ids: (marker.media_ids ?? []).filter((id) => !missing.has(id)),
    })),
  }
}

export function hasVehicleValues(snapshot: CheckInDraftSnapshot): boolean {
  return (
    (snapshot.odometer !== null || snapshot.odometer_unreadable === true) &&
    (snapshot.fuel_level !== null || snapshot.fuel_level_unreadable === true)
  )
}

/** The server stores markers as JSONB, which does not keep their key order. */
function comparableMarkers(markers: CheckInDamageMarker[]) {
  return markers.map(({ id, zone_id, type, note, media_ids }) => ({
    id,
    zone_id,
    type,
    note: note ?? '',
    media_ids: media_ids ?? [],
  }))
}

function comparable(snapshot: CheckInDraftSnapshot): string {
  return JSON.stringify({ ...snapshot, damage_markers: comparableMarkers(snapshot.damage_markers) })
}

export function snapshotsEqual(
  left: CheckInDraftSnapshot,
  right: CheckInDraftSnapshot,
): boolean {
  return comparable(left) === comparable(right)
}

type DraftField = {
  value: (snapshot: CheckInDraftSnapshot) => unknown
  copy: (from: CheckInDraftSnapshot, to: CheckInDraftSnapshot) => CheckInDraftSnapshot
}

function plainField(key: Exclude<keyof CheckInDraftSnapshot, 'condition' | 'damage_markers'>): DraftField {
  return { value: (snapshot) => snapshot[key], copy: (from, to) => ({ ...to, [key]: from[key] }) }
}

/** A draft stored before the flag existed counts as unticked. */
function flagField(key: 'odometer_unreadable' | 'fuel_level_unreadable'): DraftField {
  return { value: (snapshot) => snapshot[key] === true, copy: (from, to) => ({ ...to, [key]: from[key] }) }
}

function conditionField(key: 'tyre_season' | 'exterior_notes' | 'interior_notes'): DraftField {
  return {
    value: (snapshot) => snapshot.condition[key],
    copy: (from, to) => ({ ...to, condition: { ...to.condition, [key]: from.condition[key] } }),
  }
}

/** Every field a draft save sends. A field missing here would be overwritten without a conflict. */
const DRAFT_FIELDS: Record<Exclude<keyof CheckInDraftSnapshot, 'condition'> | keyof CheckInDraftSnapshot['condition'], DraftField> = {
  odometer: plainField('odometer'),
  fuel_level: plainField('fuel_level'),
  odometer_unreadable: flagField('odometer_unreadable'),
  fuel_level_unreadable: flagField('fuel_level_unreadable'),
  items_left: plainField('items_left'),
  key_count: plainField('key_count'),
  key_tag: plainField('key_tag'),
  warning_lights: plainField('warning_lights'),
  tyre_season: conditionField('tyre_season'),
  exterior_notes: conditionField('exterior_notes'),
  interior_notes: conditionField('interior_notes'),
  damage_markers: {
    value: (snapshot) => comparableMarkers(snapshot.damage_markers),
    copy: (from, to) => ({ ...to, damage_markers: from.damage_markers }),
  },
}

/**
 * Compares a newer server record with the open draft, field by field. `merged` is the draft with the fields that
 * only the server changed. `conflict` is set when the user has changed the same field to something else.
 */
export function reconcileDraft({
  server,
  base,
  own,
  draft,
}: {
  server: CheckInDraftSnapshot
  /** The record the draft is based on, as sent and as stored. */
  base: CheckInDraftSnapshot[]
  /** Saves of this device whose result is not known: the server may hold any of them (AUT-3901). */
  own: CheckInDraftSnapshot[]
  draft: CheckInDraftSnapshot
}): { merged: CheckInDraftSnapshot; serverChanged: boolean; taken: boolean; conflict: boolean } {
  let merged = draft
  let serverChanged = false
  let conflict = false
  for (const { value, copy } of Object.values(DRAFT_FIELDS)) {
    const text = (snapshot: CheckInDraftSnapshot) => JSON.stringify(value(snapshot))
    const onServer = text(server)
    if (base.some((content) => text(content) === onServer)) continue
    serverChanged = true
    const mine = text(draft)
    if (mine === onServer || own.some((content) => text(content) === onServer)) continue
    if (base.some((content) => text(content) === mine)) merged = copy(server, merged)
    else conflict = true
  }
  return { merged, serverChanged, taken: merged !== draft, conflict }
}
