import { describe, expect, it } from 'vitest'
import type { PartsShortage } from '@/api/types'
import { articleBrandIds, blockingShortages, canReserveFromStock, groupShortagesByMake, isCoveredByStock, isCoveredByTransfer, isOrderable, parseUnitCost, carriesAllBrands, lastUsedVendor, suggestedCost, transferNeededBy } from './shortage-groups'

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
  vendorCosts: [],
  vendorHistory: [],
  brandHasVendor: true,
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
