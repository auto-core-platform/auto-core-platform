import { describe, expect, it } from 'vitest'
import type { RevenueGroup } from '@/api/types'
import { selectableRevenueGroups } from './selectable-revenue-groups'

const group = (id: number, is_active: boolean): RevenueGroup => ({
  id,
  name: `G${id}`,
  tax_rate: 20,
  account_number: '4000',
  is_default: false,
  is_active,
  catalog_item_count: 0,
  margin_rule_count: 0,
})

describe('selectableRevenueGroups (AUT-2169)', () => {
  const groups = [group(1, true), group(2, false), group(3, false)]

  it('drops deactivated groups from the picker', () => {
    expect(selectableRevenueGroups(groups, null).map((g) => g.id)).toEqual([1])
  })

  it('keeps the group an existing rule already uses', () => {
    expect(selectableRevenueGroups(groups, 2).map((g) => g.id)).toEqual([1, 2])
  })

  it('returns an empty list when no group exists', () => {
    expect(selectableRevenueGroups([], null)).toEqual([])
  })
})
