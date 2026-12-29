import { describe, expect, it } from 'vitest'
import type { WorkshopCheckIn } from '@/api/workshop-check-in'
import {
  applyOrderPrefill,
  buildUpdatePayload,
  draftFromCheckIn,
  hasVehicleValues,
  reconcileDraft,
  type CheckInDraftSnapshot,
} from './check-in-draft'

describe('check-in draft helpers', () => {
  it('builds patch payload with expected revision', () => {
    const record: WorkshopCheckIn = {
      id: 'ci-1',
      workshop_order_id: 'order-1',
      status: 'DRAFT' as const,
      revision: 2,
      condition_json: {
        tyre_season: 'WINTER',
        exterior_notes: 'a',
        interior_notes: 'b',
      } as unknown as WorkshopCheckIn['condition_json'],
      damage_markers_json: [],
      items_left: 'umbrella',
      key_count: 1,
      key_tag: '',
      warning_lights: ['ABS'],
      odometer: 12000,
      fuel_level: 55,
      odometer_unreadable: false,
      fuel_level_unreadable: false,
      inspection_id: null,
      content_sha256: null,
      completed_at: null,
      pdf_sha256: null,
      created_at: '2026-10-17T00:00:00.000Z',
      updated_at: '2026-10-17T00:00:00.000Z',
    }

    const draft = draftFromCheckIn(record)
    const payload = buildUpdatePayload(2, draft)

    expect(payload.expected_revision).toBe(2)
    expect(payload.odometer).toBe(12000)
    expect(payload.condition?.tyre_season).toBe('WINTER')
    expect(payload.items_left).toBe('umbrella')
  })

  it('keeps km and fuel empty when the order had none and never sends them as 0', () => {
    const record = {
      id: 'ci-2',
      workshop_order_id: 'order-2',
      status: 'DRAFT',
      revision: 1,
      condition_json: {},
      damage_markers_json: [],
      items_left: '',
      key_count: 0,
      warning_lights: [],
      odometer: null,
      fuel_level: null,
    } as unknown as WorkshopCheckIn

    const draft = draftFromCheckIn(record)

    expect(draft.odometer).toBeNull()
    expect(draft.fuel_level).toBeNull()
    expect(hasVehicleValues(draft)).toBe(false)
    const payload = buildUpdatePayload(1, draft)
    expect(payload).not.toHaveProperty('odometer')
    expect(payload).not.toHaveProperty('fuel_level')
    expect(hasVehicleValues({ ...draft, odometer: 0, fuel_level: 0 })).toBe(true)
  })

  it('prefills km and fuel from the intake order only where the draft has none (AUT-1952)', () => {
    const base = draftFromCheckIn({
      id: 'ci-2', workshop_order_id: 'o', status: 'DRAFT', revision: 1,
      condition_json: {} as unknown as WorkshopCheckIn['condition_json'],
      damage_markers_json: [], items_left: '', key_count: 0, key_tag: '', warning_lights: [],
      odometer: null, fuel_level: 40, odometer_unreadable: false, fuel_level_unreadable: false, inspection_id: null, content_sha256: null,
      completed_at: null, pdf_sha256: null, created_at: '', updated_at: '',
    } as WorkshopCheckIn)
    const filled = applyOrderPrefill(base, { odometer: 88000, fuel_level: 60 })
    expect(filled.odometer).toBe(88000)
    expect(filled.fuel_level).toBe(40)
    expect(applyOrderPrefill(base, undefined)).toBe(base)
  })
})

describe('reconcileDraft', () => {
  const base = {
    odometer: 88000,
    fuel_level: 60,
    items_left: '',
    key_count: 1,
    warning_lights: [] as string[],
    condition: { tyre_season: 'UNKNOWN' as const, exterior_notes: '', interior_notes: '' },
    damage_markers: [] as CheckInDraftSnapshot['damage_markers'],
  }
  const marker = { id: 'm1', zone_id: 'ROOF' as const, type: 'DENT' as const, note: '', media_ids: [] }
  const reconcile = (server: CheckInDraftSnapshot, draft: CheckInDraftSnapshot, own: CheckInDraftSnapshot[] = []) =>
    reconcileDraft({ server, base: [base], own, draft })

  /** One change of every field a save sends, and another one for the other side. */
  const changes: Array<[string, Partial<CheckInDraftSnapshot>, Partial<CheckInDraftSnapshot>]> = [
    ['odometer', { odometer: 88500 }, { odometer: 88100 }],
    ['fuel_level', { fuel_level: 50 }, { fuel_level: 40 }],
    ['items_left', { items_left: 'Kindersitz' }, { items_left: 'Koffer' }],
    ['key_count', { key_count: 2 }, { key_count: 3 }],
    ['warning_lights', { warning_lights: ['ABS'] }, { warning_lights: ['ESP'] }],
    ['tyre_season', { condition: { ...base.condition, tyre_season: 'WINTER' } }, { condition: { ...base.condition, tyre_season: 'SUMMER' } }],
    ['exterior_notes', { condition: { ...base.condition, exterior_notes: 'nass' } }, { condition: { ...base.condition, exterior_notes: 'staubig' } }],
    ['interior_notes', { condition: { ...base.condition, interior_notes: 'Hund' } }, { condition: { ...base.condition, interior_notes: 'sauber' } }],
    ['damage_markers', { damage_markers: [marker] }, { damage_markers: [{ ...marker, id: 'm2' }] }],
  ]

  it.each(changes)('takes over %s when only the server changed it', (_field, theirs) => {
    const server = { ...base, ...theirs }
    expect(reconcile(server, base)).toEqual({ merged: server, serverChanged: true, taken: true, conflict: false })
  })

  it.each(changes)('reports a conflict when both sides changed %s', (_field, theirs, mine) => {
    expect(reconcile({ ...base, ...theirs }, { ...base, ...mine }).conflict).toBe(true)
  })

  it.each(changes)('does not mistake its own save of %s for a change by someone else', (_field, theirs, mine) => {
    const own = { ...base, ...theirs }
    expect(reconcile(own, { ...base, ...mine }, [own])).toMatchObject({ taken: false, conflict: false })
  })

  it('keeps the own edit next to the one taken over, also inside the condition', () => {
    const mine = { ...base, odometer: 88100, condition: { ...base.condition, interior_notes: 'Hund' } }
    const theirs = { ...base, items_left: 'Kindersitz', condition: { ...base.condition, exterior_notes: 'nass' } }
    expect(reconcile(theirs, mine).merged).toEqual({
      ...base,
      odometer: 88100,
      items_left: 'Kindersitz',
      condition: { tyre_season: 'UNKNOWN', exterior_notes: 'nass', interior_notes: 'Hund' },
    })
  })

  it('changes nothing when only the revision moved', () => {
    const mine = { ...base, odometer: 88100 }
    expect(reconcile({ ...base }, mine)).toEqual({ merged: mine, serverChanged: false, taken: false, conflict: false })
  })
})

describe('AUT-3912: not readable', () => {
  const draft = {
    odometer: null,
    fuel_level: null,
    odometer_unreadable: true,
    fuel_level_unreadable: true,
    items_left: '',
    key_count: 0,
    warning_lights: [],
    condition: { tyre_season: 'UNKNOWN' as const, exterior_notes: '', interior_notes: '' },
    damage_markers: [],
  }

  it('counts as captured, is saved without numbers and is not refilled from the order', () => {
    expect(hasVehicleValues(draft)).toBe(true)
    const payload = buildUpdatePayload(1, draft)
    expect(payload).toMatchObject({ odometer_unreadable: true, fuel_level_unreadable: true })
    expect(payload).not.toHaveProperty('odometer')
    expect(applyOrderPrefill(draft, { odometer: 5, fuel_level: 5 })).toMatchObject({ odometer: null, fuel_level: null })
  })

  it('carries the key tag and takes over a change from the order page (AUT-4041)', () => {
    const draft = { ...draftFromCheckIn({ key_tag: '12', condition_json: {}, damage_markers_json: [] } as unknown as WorkshopCheckIn) }
    expect(buildUpdatePayload(1, draft).key_tag).toBe('12')

    const result = reconcileDraft({ server: { ...draft, key_tag: '7' }, base: [draft], own: [], draft })

    expect(result).toMatchObject({ conflict: false, merged: { key_tag: '7' } })
  })

})
