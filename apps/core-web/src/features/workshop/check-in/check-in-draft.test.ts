import { describe, expect, it } from 'vitest'
import type { WorkshopCheckIn } from '@/api/workshop-check-in'
import { buildUpdatePayload, draftFromCheckIn, hasVehicleValues } from './check-in-draft'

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
      warning_lights: ['ABS'],
      odometer: 12000,
      fuel_level: 55,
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
})
