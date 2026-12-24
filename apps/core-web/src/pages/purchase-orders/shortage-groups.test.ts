import { describe, expect, it } from 'vitest'
import type { PartsShortage } from '@/api/types'
import type { Vendor } from '@/api/types'
import { articleBrandIds, blockingShortages, canReserveFromStock, groupShortagesByMake, groupShortagesByVendor, isCoveredByStock, isCoveredByTransfer, isOrderable, parseUnitCost, suggestVendors, transferNeededBy, vendorsForBrands } from './shortage-groups'

const shortage = (overrides: Partial<PartsShortage>): PartsShortage => ({
  workshopOrderId: 'wo-1',
  workshopOrderNumber: 'WO-2026-0003',
  workshopTaskId: 'task-1',
  workshopTaskLineItemId: 'line-1',
  itemNo: 'BP-1',
  description: 'Bremsbeläge',
  lineQuantity: '1',
  consumedQuantity: '0',
  activeCommitment: '0',
  shortageQuantity: '1',
  siteId: 'site-1',
  vehicleMake: 'VW',
  vehicleMakeBrandId: 7,
  plate: 'W-7741UA',
  scheduledStartAt: null,
  catalogItemId: 'cat-1',
  suggestedUnitCost: null,
  freeQuantity: '0',
  reserveLocationId: null,
  openOrderQuantity: '0',
  openOrders: [],
  catalogItemBrandId: null,
  catalogItemBrandName: null,
  catalogItemUnit: 'pcs',
  otherSiteStock: [],
  openTransfers: [],
  suggestedVendorIds: [],
  ...overrides,
})

describe('shortage-groups', () => {
  it('groups lines per vehicle make in first-seen order', () => {
    const groups = groupShortagesByMake([
      shortage({ workshopTaskLineItemId: 'a' }),
      shortage({ workshopTaskLineItemId: 'b', vehicleMake: 'BMW', vehicleMakeBrandId: 3 }),
      shortage({ workshopTaskLineItemId: 'c' }),
    ])
    expect(groups.map((group) => [group.make, group.shortages.length])).toEqual([
      ['VW', 2],
      ['BMW', 1],
    ])
  })

  it('keeps makes without a brand in their own group', () => {
    const groups = groupShortagesByMake([shortage({ vehicleMakeBrandId: null })])
    expect(groups[0]?.brandId).toBeNull()
  })

  it('orders lines with a catalog item, with or without a brand (AUT-2780)', () => {
    expect(isOrderable(shortage({}))).toBe(true)
    expect(isOrderable(shortage({ catalogItemId: null }))).toBe(false)
    expect(isOrderable(shortage({ vehicleMakeBrandId: null }))).toBe(true)
  })

  it.each([
    ['12,5', 12.5],
    ['1.234', 1234],
    ['1.234,50', 1234.5],
    ['3.5', 3.5],
    ['3.456', 3456],
    ['3.4567', null],
    ['0', 0],
    ['', null],
    ['-1', null],
    ['abc', null],
    ['-3', null],
    ['12,345', null],
    ['99999,99', 99999.99],
    ['99.999,99', 99999.99],
    ['99999,999', null],
    ['100000', null],
    ['99999999999', null],
  ])('parses unit cost %j as %j', (raw, expected) => {
    expect(parseUnitCost(raw)).toBe(expected)
  })
})

describe('stock coverage (AUT-2763)', () => {
  it('is covered only when the free stock reaches the whole shortage', () => {
    expect(isCoveredByStock(shortage({ shortageQuantity: '4', freeQuantity: '20' }))).toBe(true)
    expect(isCoveredByStock(shortage({ shortageQuantity: '4', freeQuantity: '4' }))).toBe(true)
    expect(isCoveredByStock(shortage({ shortageQuantity: '4', freeQuantity: '3' }))).toBe(false)
  })

  it('reserves only when the server named one bin and the line has a catalog item', () => {
    expect(canReserveFromStock(shortage({ reserveLocationId: 'bin-1' }))).toBe(true)
    expect(canReserveFromStock(shortage({ reserveLocationId: null }))).toBe(false)
    expect(canReserveFromStock(shortage({ reserveLocationId: 'bin-1', catalogItemId: null }))).toBe(false)
  })
})

describe('vendor matching by article brand (AUT-2757)', () => {
  const vendor = (id: string, ...brandIds: number[]) =>
    ({ id, name: id, supportedBrands: brandIds.map((brandId) => ({ id: brandId, name: `b${brandId}` })) }) as unknown as Vendor

  it('keeps vendors that carry all brands; no brand means no constraint', () => {
    const vendors = [vendor('a', 1), vendor('b', 1, 2), { id: 'c', name: 'c' } as unknown as Vendor]
    expect(vendorsForBrands(vendors, [1, 2]).map((v) => v.id)).toEqual(['b'])
    expect(vendorsForBrands(vendors, []).map((v) => v.id)).toEqual(['a', 'b', 'c'])
  })

  it('collects the distinct article brands', () => {
    const lines = [shortage({ catalogItemBrandId: 1 }), shortage({ catalogItemBrandId: 1 }), shortage({ catalogItemBrandId: null })]
    expect(articleBrandIds(lines)).toEqual([1])
  })

  it('blames parts no vendor carries, else all branded parts', () => {
    const bosch = shortage({ workshopTaskLineItemId: 'x', catalogItemBrandId: 1 })
    const vw = shortage({ workshopTaskLineItemId: 'y', catalogItemBrandId: 2 })
    expect(blockingShortages([vendor('a', 1)], [bosch, vw])).toEqual([vw])
    expect(blockingShortages([vendor('a', 1), vendor('b', 2)], [bosch, vw])).toEqual([bosch, vw])
  })
})

describe('open transfers of a shortage line (AUT-3545)', () => {
  const transfer = (quantity: string) => ({ transferId: quantity, transferNumber: 'TR-1', fromSiteName: 'Wien', status: 'REQUESTED' as const, quantity })

  it('covers the line only when the open quantities reach the shortage', () => {
    expect(isCoveredByTransfer(shortage({ shortageQuantity: '2', openTransfers: [] }))).toBe(false)
    expect(isCoveredByTransfer(shortage({ shortageQuantity: '2', openTransfers: [transfer('1')] }))).toBe(false)
    expect(isCoveredByTransfer(shortage({ shortageQuantity: '2', openTransfers: [transfer('1'), transfer('1.000')] }))).toBe(true)
  })

  it('takes the appointment day in Vienna as needed-by date unless it is past', () => {
    const now = new Date('2030-03-10T12:00:00.000Z')
    expect(transferNeededBy('2030-03-12T23:30:00.000Z', now)).toBe('2030-03-13')
    expect(transferNeededBy('2030-03-10T06:00:00.000Z', now)).toBe('2030-03-10')
    expect(transferNeededBy('2030-03-09T08:00:00.000Z', now)).toBe('')
    expect(transferNeededBy(null, now)).toBe('')
  })
})

describe('vendor proposal (AUT-2781)', () => {
  const vendor = (id: string, brandIds: number[], isActive = true) =>
    ({ id, name: id, is_active: isActive, supportedBrands: brandIds.map((brandId) => ({ id: brandId, name: `b${brandId}` })) }) as unknown as Vendor
  const line = (id: string, overrides: Partial<PartsShortage> = {}) => shortage({ workshopTaskLineItemId: id, ...overrides })

  it('takes the first candidate that is active and carries the brand', () => {
    const vendors = [vendor('gone', [1], false), vendor('wrong', [2]), vendor('right', [1])]
    const proposals = suggestVendors([line('a', { catalogItemBrandId: 1, suggestedVendorIds: ['gone', 'wrong', 'right'] })], vendors)
    expect(proposals.get('a')).toBe('right')
  })

  it('bundles branded parts on the vendor that carries most of them', () => {
    const vendors = [vendor('a-only', [1]), vendor('both', [1, 2])]
    const proposals = suggestVendors([line('x', { catalogItemBrandId: 1 }), line('y', { catalogItemBrandId: 2 })], vendors)
    expect([proposals.get('x'), proposals.get('y')]).toEqual(['both', 'both'])
  })

  it('adds a part without brand to the vendor with most lines and never picks one of several at random', () => {
    const vendors = [vendor('a', []), vendor('b', [1])]
    const withBranded = suggestVendors([line('x', { catalogItemBrandId: 1 }), line('free')], vendors)
    expect(withBranded.get('free')).toBe('b')
    expect(suggestVendors([line('free')], vendors).has('free')).toBe(false)
    expect(suggestVendors([line('free')], [vendor('a', [])]).get('free')).toBe('a')
  })

  it('proposes nothing for a brand no vendor carries or a line without article', () => {
    const vendors = [vendor('a', [1])]
    const proposals = suggestVendors([line('x', { catalogItemBrandId: 9 }), line('y', { catalogItemId: null })], vendors)
    expect(proposals.size).toBe(0)
  })

  it('puts lines of different makes of one vendor into one group, the unassigned ones last', () => {
    const lines = [line('none'), line('vw'), line('audi', { vehicleMake: 'Audi', vehicleMakeBrandId: 9 })]
    const groups = groupShortagesByVendor(lines, (item) => (item.workshopTaskLineItemId === 'none' ? null : 'v-1'))
    expect(groups.map((group) => [group.vendorId, group.shortages.length])).toEqual([['v-1', 2], [null, 1]])
  })
})
