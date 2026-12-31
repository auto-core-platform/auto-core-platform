import { describe, expect, it } from 'vitest'
import type { PartsShortage } from '@/api/types'
import { articleBrandIds, blockingShortages, canReserveFromStock, groupShortagesByMake, groupShortagesByVendor, isCoveredByStock, isCoveredByTransfer, isOrderable, parseUnitCost, carriesAllBrands, lastUsedVendor, suggestedCost, suggestVendors, transferNeededBy, vendorPool } from './shortage-groups'

const shortage = (overrides: Partial<PartsShortage>): PartsShortage => ({
  workshopOrderId: 'wo-1',
  workshopOrderNumber: 'WO-2026-0003',
  workshopTaskId: 'task-1',
  workshopTaskLineItemId: 'line-1',
  itemNo: 'BP-1',
  description: 'Bremsbeläge',
  notFoundBin: null,
  lineQuantity: '1',
  consumedQuantity: '0',
  activeCommitment: '0',
  shortageQuantity: '1',
  siteId: 'site-1',
  vehicleMake: 'VW',
  vehicleMakeBrandId: 7,
  plate: 'W-7741UA',
  customerName: 'Erika Musterfrau',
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
  vendorCosts: [],
  vendorHistory: [],
  brandHasVendor: true,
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
    ['3.4567', 3.4567],
    ['0.034', 0.034],
    ['3.45678', null],
    ['0', 0],
    ['', null],
    ['-1', null],
    ['abc', null],
    ['-3', null],
    ['12,345', 12.345],
    ['12,34567', null],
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
  it('accepts vendors that carry all brands; no brand means no constraint', () => {
    expect(carriesAllBrands([1, 2], [1, 2])).toBe(true)
    expect(carriesAllBrands([1], [1, 2])).toBe(false)
    expect(carriesAllBrands([], [])).toBe(true)
    // AUT-4351: a vendor without assigned brands is not restricted.
    expect(carriesAllBrands([], [1, 2])).toBe(true)
  })

  it('collects the distinct article brands', () => {
    const lines = [shortage({ catalogItemBrandId: 1 }), shortage({ catalogItemBrandId: 1 }), shortage({ catalogItemBrandId: null })]
    expect(articleBrandIds(lines)).toEqual([1])
  })

  it('blames parts no vendor carries, else all branded parts', () => {
    const bosch = shortage({ workshopTaskLineItemId: 'x', catalogItemBrandId: 1 })
    const vw = shortage({ workshopTaskLineItemId: 'y', catalogItemBrandId: 2 })
    const unserved = { ...vw, brandHasVendor: false }
    expect(blockingShortages([bosch, unserved])).toEqual([unserved])
    expect(blockingShortages([bosch, vw])).toEqual([bosch, vw])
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

describe('vendor preselection and price (AUT-2782)', () => {
  const use = (vendorId: string, lastOrderedAt: string, ...brandIds: number[]) => ({ vendorId, vendorName: vendorId, brandIds, lastOrderedAt })

  it('takes the newest order across the lines among the fitting vendors', () => {
    const lines = [
      shortage({ vendorHistory: [use('old', '2030-01-01T00:00:00.000Z', 1)] }),
      shortage({ vendorHistory: [use('wrong-brand', '2030-03-01T00:00:00.000Z', 2), use('new', '2030-02-01T00:00:00.000Z', 1)] }),
    ]
    expect(lastUsedVendor(lines, [1])?.id).toBe('new')
    expect(lastUsedVendor(lines, [3])).toBeNull()
  })

  it('suggests the vendor price, else the article price, else nothing', () => {
    const line = shortage({ suggestedUnitCost: '12', vendorCosts: [{ vendorId: 'a', unitCost: '11.9' }] })
    expect(suggestedCost(line, 'a')).toBe('11.9')
    expect(suggestedCost(line, 'b')).toBe('12')
    expect(suggestedCost(shortage({}), 'a')).toBe('')
  })
})

describe('vendor proposal (AUT-2781)', () => {
  const vendor = (id: string, brandIds: number[]) => ({ id, name: id, brandIds })
  const line = (id: string, overrides: Partial<PartsShortage> = {}) => shortage({ workshopTaskLineItemId: id, ...overrides })

  it('takes the first known candidate that carries the brand', () => {
    const vendors = [vendor('wrong', [2]), vendor('right', [1])]
    const proposals = suggestVendors([line('a', { catalogItemBrandId: 1, suggestedVendorIds: ['gone', 'wrong', 'right'] })], vendors)
    expect(proposals.get('a')).toBe('right')
  })

  it('proposes the vendor last ordered from before the other fitting ones (AUT-2782)', () => {
    const history = [{ vendorId: 'z', vendorName: 'z', brandIds: [1], lastOrderedAt: '2030-01-01T00:00:00.000Z' }]
    const proposals = suggestVendors([line('x', { catalogItemBrandId: 1, vendorHistory: history })], [vendor('a', [1]), vendor('z', [1])])
    expect(proposals.get('x')).toBe('z')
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

  it('AUT-4351: proposes by assigned brands first, a vendor without brands only when it is the only fit', () => {
    const branded = [line('x', { catalogItemBrandId: 1 })]
    expect(suggestVendors(branded, [vendor('a-open', []), vendor('b', [1])]).get('x')).toBe('b')
    expect(suggestVendors(branded, [vendor('open', []), vendor('other', [2])]).get('x')).toBe('open')
    expect(suggestVendors(branded, [vendor('open', []), vendor('open-2', [])]).has('x')).toBe(false)
  })

  it('proposes nothing for a brand no vendor carries or a line without article', () => {
    const vendors = [vendor('a', [1])]
    const proposals = suggestVendors([line('x', { catalogItemBrandId: 9 }), line('y', { catalogItemId: null })], vendors)
    expect(proposals.size).toBe(0)
  })

  it('knows every vendor once, also those only an order history or a search named (AUT-2782)', () => {
    const history = [line('a', { vendorHistory: [{ vendorId: 'h', vendorName: 'h', brandIds: [1], lastOrderedAt: '2030-01-01T00:00:00.000Z' }] })]
    const pool = vendorPool([vendor('p', [1])], history, [vendor('p', [1]), vendor('s', [1])])
    expect(pool.map((entry) => entry.id).sort()).toEqual(['h', 'p', 's'])
  })

  it('puts lines of different makes of one vendor into one group, the unassigned ones last', () => {
    const lines = [line('none'), line('vw'), line('audi', { vehicleMake: 'Audi', vehicleMakeBrandId: 9 })]
    const groups = groupShortagesByVendor(lines, (item) => (item.workshopTaskLineItemId === 'none' ? null : 'v-1'))
    expect(groups.map((group) => [group.vendorId, group.shortages.length])).toEqual([['v-1', 2], [null, 1]])
  })
})
