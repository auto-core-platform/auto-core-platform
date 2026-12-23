import { describe, expect, it } from 'vitest'
import type { TyreSet } from '@/api/tyre-storage'
import {
  buildCheckInBody,
  buildCheckOutBody,
  buildCreateBody,
  isSwapValid,
  NEW_SET,
  oppositeSeason,
  pickIncoming,
  pickOutgoingSet,
  type SwapDraft,
} from './tyre-swap-model'

const set = (patch: Partial<TyreSet>) => ({ id: 's', season: 'WINTER', status: 'IN_STORAGE', ...patch }) as TyreSet
const draft: SwapDraft = {
  outgoingId: 'out', incomingId: NEW_SET, season: 'SUMMER', label: ' Sommer W-1 ', locationId: 'rack', binLabel: ' A3 ', rimType: '', odometer: '88.000',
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

  it('needs a rack, a valid odometer and for a new set season and name', () => {
    expect(isSwapValid(draft)).toBe(true)
    expect(isSwapValid({ ...draft, locationId: '' })).toBe(false)
    expect(isSwapValid({ ...draft, odometer: '45,3' })).toBe(false)
    expect(isSwapValid({ ...draft, season: '' })).toBe(false)
    expect(isSwapValid({ ...draft, label: ' ' })).toBe(false)
    expect(isSwapValid({ ...draft, incomingId: 'x', season: '', label: '' })).toBe(true)
  })

  it('links all three bodies to the order and sends the odometer once as a number', () => {
    expect(buildCheckOutBody(draft, ctx)).toEqual({ workshopOrderId: 'wo', odometer: 88000 })
    expect(buildCheckInBody(draft, ctx)).toEqual({ workshopOrderId: 'wo', odometer: 88000, locationId: 'rack', binLabel: 'A3' })
    expect(buildCreateBody(draft, ctx)).toEqual({
      workshopOrderId: 'wo', odometer: 88000, locationId: 'rack', binLabel: 'A3',
      customerId: 'c', vehicleId: 'v', label: 'Sommer W-1', season: 'SUMMER', tyreCount: 4,
    })
  })

  it('sends a picked rim type with the incoming set and nothing without a pick', () => {
    expect(buildCheckInBody({ ...draft, rimType: 'STEEL' }, ctx).rimType).toBe('STEEL')
    expect(buildCreateBody({ ...draft, rimType: 'ALLOY' }, ctx).rimType).toBe('ALLOY')
    expect(buildCheckInBody(draft, ctx).rimType).toBeUndefined()
    expect(buildCreateBody(draft, ctx).rimType).toBeUndefined()
    expect(buildCheckOutBody({ ...draft, rimType: 'ALLOY' }, ctx)).not.toHaveProperty('rimType')
  })
})
