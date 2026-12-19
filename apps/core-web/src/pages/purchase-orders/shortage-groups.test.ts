import { describe, expect, it } from 'vitest'
import type { PartsShortage } from '@/api/types'
import { canReserveFromStock, groupShortagesByMake, isCoveredByStock, isOrderable, parseUnitCost } from './shortage-groups'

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

  it('orders only lines with a catalog item and a brand', () => {
    expect(isOrderable(shortage({}))).toBe(true)
    expect(isOrderable(shortage({ catalogItemId: null }))).toBe(false)
    expect(isOrderable(shortage({ vehicleMakeBrandId: null }))).toBe(false)
  })

  it.each([
    ['12,5', 12.5],
    ['3.456', 3.46],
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
