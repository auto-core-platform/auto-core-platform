import { describe, expect, it } from 'vitest'
import type { PartsShortage } from '@/api/types'
import { groupShortagesByMake, isOrderable, parseUnitCost } from './shortage-groups'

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
