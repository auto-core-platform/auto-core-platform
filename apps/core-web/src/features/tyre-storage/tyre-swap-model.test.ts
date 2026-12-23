import { describe, expect, it } from 'vitest'
import type { TyreSet } from '@/api/tyre-storage'
import {
  buildCheckInBody,
  buildCheckOutBody,
  buildCreateBody,
  NEW_SET,
  oppositeSeason,
  pickIncoming,
  pickOutgoingSet,
  swapBlockedReason,
  type SwapDraft,
} from './tyre-swap-model'

const set = (patch: Partial<TyreSet>) => ({ id: 's', season: 'WINTER', status: 'IN_STORAGE', ...patch }) as TyreSet
const draft: SwapDraft = {
  outgoingId: 'out', incomingId: NEW_SET, season: 'SUMMER', label: ' Sommer W-1 ', locationId: 'rack', binLabel: ' A3 ', odometer: '88.000', billStorageFee: true,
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

  it('adds wheels and fee to the incoming set and the warning note to the check-out', () => {
    const measurement = { weightClass: 'UP_TO_3500_KG' as const, wheels: [] }
    const extras = { measurement, billFee: true }
    expect(buildCheckInBody(draft, ctx, extras)).toMatchObject({ billStorageFee: true, wheels: [], weightClass: 'UP_TO_3500_KG' })
    expect(buildCreateBody(draft, ctx, extras)).toMatchObject({ billStorageFee: true, wheels: [] })
    expect(buildCheckOutBody(draft, ctx, 'Warnung')).toMatchObject({ note: 'Warnung' })
  })

  it('links all three bodies to the order and sends the odometer once as a number', () => {
    expect(buildCheckOutBody(draft, ctx)).toEqual({ workshopOrderId: 'wo', odometer: 88000 })
    expect(buildCheckInBody(draft, ctx)).toEqual({ workshopOrderId: 'wo', odometer: 88000, locationId: 'rack', binLabel: 'A3' })
    expect(buildCreateBody(draft, ctx)).toEqual({
      workshopOrderId: 'wo', odometer: 88000, locationId: 'rack', binLabel: 'A3',
      customerId: 'c', vehicleId: 'v', label: 'Sommer W-1', season: 'SUMMER', tyreCount: 4,
    })
  })
})
