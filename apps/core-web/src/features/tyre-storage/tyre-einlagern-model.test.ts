import { describe, expect, it } from 'vitest'
import type { TyreSet } from '@/api/tyre-storage'
import { measurement } from '@/features/tyre-report/tyre-report.test-fixtures'
import {
  buildCheckInBody,
  buildCreateBody,
  firstInvalidStep,
  pickPrefillMeasurement,
  pickSameSeasonSets,
  seasonToStore,
  suggestLabel,
  suggestPlannedSwapOn,
  type EinlagernDraft,
} from './tyre-einlagern-model'
import { initialDraft } from './use-einlagern-flow'

const settings = { winterSwapMonth: 10, winterSwapDay: 15, summerSwapMonth: 4, summerSwapDay: 15 }
const base: TyreSet = {
  id: 's', number: 'TS-1', customerId: 'c', siteId: 'x', label: 'L', season: 'WINTER', tyreCount: 4, rimType: 'NONE',
  status: 'IN_STORAGE', dotCodes: [],
}
const at = (measuredAt: string) => ({ ...measurement, id: measuredAt, measuredAt })
const draft: EinlagernDraft = {
  ...initialDraft(null, 'veh-1'),
  customer: { id: 'cust-1' } as EinlagernDraft['customer'],
  label: ' Winter W-1 ', season: 'WINTER', plannedSwapOn: '2026-10-15', locationId: 'rack-1', binLabel: ' A3 ', odometer: '42000',
}
const wheels = (['FL', 'FR', 'RL', 'RR'] as const).map((position) => ({
  position, season: 'WINTER' as const, construction: 'RADIAL' as const, winterMarking: 'M_S' as const,
  brand: 'Conti', model: 'WC', size: '205/55 R16', dot: '2321', treadMiddleMm: 4,
}))

describe('seasonToStore', () => {
  it('stores winter wheels from March to August and summer wheels from September to February', () => {
    expect([1, 2, 3, 8, 9, 12].map((month) => seasonToStore(new Date(Date.UTC(2026, month - 1, 15))))).toEqual([
      'SUMMER', 'SUMMER', 'WINTER', 'WINTER', 'SUMMER', 'SUMMER',
    ])
  })

  it('takes the month of the workshop, not of UTC', () => {
    expect(seasonToStore(new Date('2026-02-28T23:30:00Z'))).toBe('WINTER')
  })
})

describe('suggestLabel', () => {
  it('joins season and plate and drops a missing plate', () => {
    expect(suggestLabel('Winter', 'W-1')).toBe('Winter W-1')
    expect(suggestLabel('Winter', null)).toBe('Winter')
  })
})

describe('suggestPlannedSwapOn', () => {
  it('uses the next occurrence of the season swap day, today included', () => {
    expect(suggestPlannedSwapOn('WINTER', settings, new Date(2026, 11, 5))).toBe('2027-10-15')
    expect(suggestPlannedSwapOn('WINTER', settings, new Date(2026, 9, 15))).toBe('2026-10-15')
    expect(suggestPlannedSwapOn('SUMMER', settings, new Date(2026, 11, 5))).toBe('2027-04-15')
  })

  it('matches the backend rule on 2026-12-20 with default swap dates (01.03. / 01.10.)', () => {
    const defaults = { winterSwapMonth: 10, winterSwapDay: 1, summerSwapMonth: 3, summerSwapDay: 1 }
    const dec20 = new Date(2026, 11, 20)
    expect(suggestPlannedSwapOn('SUMMER', defaults, dec20)).toBe('2027-03-01')
    expect(suggestPlannedSwapOn('WINTER', defaults, dec20)).toBe('2027-10-01')
    expect(suggestPlannedSwapOn('ALL_SEASON', defaults, dec20)).toBe('')
  })

  it('suggests nothing for all-season sets, no season or missing settings', () => {
    expect(suggestPlannedSwapOn('ALL_SEASON', settings)).toBe('')
    expect(suggestPlannedSwapOn('', settings)).toBe('')
    expect(suggestPlannedSwapOn('WINTER', undefined)).toBe('')
  })
})

describe('pickPrefillMeasurement', () => {
  it('takes the newest measurement of a set of the same season and ignores the set itself', () => {
    const sets = [
      { ...base, id: 'a', latestMeasurement: at('2025-10-01T00:00:00Z') },
      { ...base, id: 'b', latestMeasurement: at('2026-03-01T00:00:00Z') },
      { ...base, id: 'c', season: 'SUMMER' as const, latestMeasurement: at('2026-09-01T00:00:00Z') },
      { ...base, id: 'd' },
    ]
    expect(pickPrefillMeasurement(sets, 'WINTER')?.measuredAt).toBe('2026-03-01T00:00:00Z')
    expect(pickPrefillMeasurement(sets, 'WINTER', 'b')?.measuredAt).toBe('2025-10-01T00:00:00Z')
  })

  it('has no prefill without season or without a measured set', () => {
    expect(pickPrefillMeasurement([{ ...base, latestMeasurement: at('2026-03-01T00:00:00Z') }], '')).toBeUndefined()
    expect(pickPrefillMeasurement([base], 'WINTER')).toBeUndefined()
  })
})

describe('firstInvalidStep', () => {
  it('points to the set step, then the storage step, and skips the set step for an existing set', () => {
    expect(firstInvalidStep({ ...draft, season: '' }, false)).toBe('set')
    expect(firstInvalidStep({ ...draft, vehicleId: '' }, false)).toBe('set')
    expect(firstInvalidStep({ ...draft, customer: null }, false)).toBe('set')
    expect(firstInvalidStep({ ...draft, label: '  ' }, false)).toBe('set')
    expect(firstInvalidStep({ ...draft, locationId: '' }, false)).toBe('storage')
    expect(firstInvalidStep({ ...draft, season: '', locationId: '' }, true)).toBe('storage')
    expect(firstInvalidStep(draft, false)).toBeNull()
    expect(firstInvalidStep(draft, false, false, true)).toBe('storage')
  })
})

describe('odometer text (AUT-2311)', () => {
  it.each(['45.3', '1.234,5', 'abc'])('rejects "%s" as storage step input', (odometer) => {
    expect(firstInvalidStep({ ...draft, odometer }, false)).toBe('storage')
  })

  it.each(['45.300', '45,300', '45 300', '45300'])('sends 45300 for "%s"', (odometer) => {
    expect(firstInvalidStep({ ...draft, odometer }, false)).toBeNull()
    expect(buildCheckInBody({ ...draft, odometer }, { wheels, weightClass: 'UP_TO_3500_KG' }).odometer).toBe(45300)
  })
})

describe('request bodies', () => {
  it('builds one create body with the measurement, trimmed text and numeric odometer', () => {
    expect(buildCreateBody(draft, { wheels, weightClass: 'UP_TO_3500_KG' })).toEqual({
      customerId: 'cust-1', vehicleId: 'veh-1', label: 'Winter W-1', season: 'WINTER', tyreCount: 4, plannedSwapOn: '2026-10-15',
      locationId: 'rack-1', binLabel: 'A3', workshopOrderId: undefined, odometer: 42000, wheels, weightClass: 'UP_TO_3500_KG',
    })
  })

  it('builds the check-in body without set fields', () => {
    const body = buildCheckInBody({ ...draft, odometer: '', workshopOrderId: 'order-1' }, { wheels, weightClass: 'OVER_3500_KG' })
    expect(body).toEqual({ locationId: 'rack-1', binLabel: 'A3', workshopOrderId: 'order-1', odometer: undefined, tyreCount: wheels.length, wheels, weightClass: 'OVER_3500_KG' })
  })
})

describe('pickSameSeasonSets / confirmation gate', () => {
  const set = (id: string, season: 'SUMMER' | 'WINTER', status: 'IN_STORAGE' | 'ON_VEHICLE' | 'RETURNED') =>
    ({ id, season, status }) as Parameters<typeof pickSameSeasonSets>[0][number]
  it('keeps stored and on-vehicle sets of the season only', () => {
    const sets = [set('a', 'SUMMER', 'IN_STORAGE'), set('b', 'SUMMER', 'ON_VEHICLE'), set('c', 'SUMMER', 'RETURNED'), set('d', 'WINTER', 'IN_STORAGE')]
    expect(pickSameSeasonSets(sets, 'SUMMER').map((s) => s.id)).toEqual(['a', 'b'])
    expect(pickSameSeasonSets(sets, '')).toEqual([])
  })
  it('blocks the set step until a duplicate is confirmed', () => {
    expect(firstInvalidStep(draft, false, true)).toBe('set')
    expect(firstInvalidStep({ ...draft, duplicateConfirmed: true }, false, true)).toBeNull()
  })
})
