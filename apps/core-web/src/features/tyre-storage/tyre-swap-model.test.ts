import { describe, expect, it } from 'vitest'
import type { TyreSet } from '@/api/tyre-storage'
import {
  buildSwapBody,
  NEW_SET,
  oppositeSeason,
  pickIncoming,
  pickOutgoingSet,
  swapBlockedReason,
  type SwapDraft,
} from './tyre-swap-model'

const set = (patch: Partial<TyreSet>) => ({ id: 's', season: 'WINTER', status: 'IN_STORAGE', ...patch }) as TyreSet
const draft: SwapDraft = {
  outgoingId: 'out', incomingId: NEW_SET, season: 'SUMMER', label: ' Sommer W-1 ', locationId: 'rack', binLabel: ' A3 ', rimType: '', odometer: '88.000', billStorageFee: true,
}
const ctx = { workshopOrderId: 'wo', customerId: 'c', vehicleId: 'v' }

describe('tyre swap model', () => {
  it('flips the season and leaves all-season open', () => {
    expect(oppositeSeason('WINTER')).toBe('SUMMER')
    expect(oppositeSeason('SUMMER')).toBe('WINTER')
    expect(oppositeSeason('ALL_SEASON')).toBe('')
  })

  it('hands out the stored set with the earliest planned swap', () => {
    const picked = pickOutgoingSet([
      set({ id: 'late', plannedSwapOn: '2027-04-01' }),
      set({ id: 'soon', plannedSwapOn: '2026-12-01' }),
      set({ id: 'vehicle', status: 'ON_VEHICLE' }),
    ])
    expect(picked?.id).toBe('soon')
    expect(pickOutgoingSet([set({ status: 'ON_VEHICLE' })])).toBeUndefined()
  })

  it('takes the on-vehicle set of the opposite season, else the only one, else a new set', () => {
    const out = set({ id: 'out', season: 'WINTER' })
    expect(pickIncoming([set({ id: 'a', season: 'ALL_SEASON', status: 'ON_VEHICLE' }), set({ id: 'b', season: 'SUMMER', status: 'ON_VEHICLE' })], out)).toBe('b')
    expect(pickIncoming([set({ id: 'a', season: 'ALL_SEASON', status: 'ON_VEHICLE' })], out)).toBe('a')
    expect(pickIncoming([set({ id: 'a', status: 'ON_VEHICLE' }), set({ id: 'b', status: 'ON_VEHICLE' })], out)).toBe(NEW_SET)
    expect(pickIncoming([out], out)).toBe(NEW_SET)
  })

  it('names what is still missing: set, season, name, rack, bin, odometer', () => {
    const free = { blocked: false, pending: false }
    expect(swapBlockedReason(draft, free)).toBeNull()
    expect(swapBlockedReason({ ...draft, outgoingId: '' }, free)).toBe('tyreStorage.swap.outgoingRequired')
    expect(swapBlockedReason(draft, free, 'pending')).toBe('tyreStorage.swap.checkPending')
    expect(swapBlockedReason(draft, free, 'failed')).toBe('tyreStorage.swap.checkFailed')
    expect(swapBlockedReason({ ...draft, season: '' }, free)).toBe('tyreStorage.einlagern.errors.season')
    expect(swapBlockedReason({ ...draft, label: ' ' }, free)).toBe('tyreStorage.einlagern.errors.label')
    expect(swapBlockedReason({ ...draft, locationId: '' }, free)).toBe('tyreStorage.einlagern.errors.rack')
    expect(swapBlockedReason(draft, { blocked: true, pending: true })).toBe('tyreStorage.einlagern.reason.binPending')
    expect(swapBlockedReason(draft, { blocked: true, pending: false })).toBe('tyreStorage.einlagern.reason.binOccupied')
    expect(swapBlockedReason({ ...draft, odometer: '45,3' }, free)).toBe('tyreStorage.actionDialog.odometerInvalid')
    expect(swapBlockedReason({ ...draft, incomingId: 'x', season: '', label: '' }, free)).toBeNull()
  })

  it('sends both steps in one body with the odometer as a number and either a new or a known set', () => {
    const shared = { workshopOrderId: 'wo', outgoingId: 'out', odometer: 88000, locationId: 'rack', binLabel: 'A3' }
    expect(buildSwapBody(draft, ctx)).toEqual({
      ...shared,
      newSet: { customerId: 'c', vehicleId: 'v', label: 'Sommer W-1', season: 'SUMMER', tyreCount: 4 },
    })
    expect(buildSwapBody({ ...draft, incomingId: 'in' }, ctx)).toEqual({ ...shared, incomingId: 'in' })
  })

  it('adds the warning note, the wheels and the fee to the swap', () => {
    const measurement = { weightClass: 'UP_TO_3500_KG' as const, wheels: [] }
    expect(buildSwapBody(draft, ctx, { note: 'Warnung', measurement, billFee: true })).toMatchObject({
      note: 'Warnung', billStorageFee: true, wheels: [], weightClass: 'UP_TO_3500_KG',
    })
  })

  it('gives a new set the number of measured wheels', () => {
    const wheel = { position: 'FL' as const, season: 'SUMMER' as const, treadMiddleMm: 5, construction: 'RADIAL' as const, winterMarking: 'NONE' as const }
    const measurement = { weightClass: 'UP_TO_3500_KG' as const, wheels: Array.from({ length: 5 }, () => wheel) }
    expect(buildSwapBody(draft, ctx, { measurement }).newSet?.tyreCount).toBe(5)
  })

  it('sends a picked rim type with the swap and nothing without a pick', () => {
    expect(buildSwapBody({ ...draft, rimType: 'STEEL', incomingId: 'in' }, ctx).rimType).toBe('STEEL')
    expect(buildSwapBody({ ...draft, rimType: 'ALLOY' }, ctx).rimType).toBe('ALLOY')
    expect(buildSwapBody(draft, ctx).rimType).toBeUndefined()
    expect(buildSwapBody(draft, ctx, { confirmOtherOwner: true }).confirmOtherOwner).toBe(true)
    expect(buildSwapBody(draft, ctx, { confirmOtherOwner: false }).confirmOtherOwner).toBeUndefined()
  })
})
