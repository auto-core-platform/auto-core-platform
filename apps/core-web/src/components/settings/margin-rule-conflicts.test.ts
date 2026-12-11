import { describe, expect, it } from 'vitest'

import type { MarginRule } from '@/api/types'
import {
  findDuplicatePriorities,
  findShadowedRules,
  isEmptyCostRange,
  isPriorityTaken,
  nextFreePriority,
} from './margin-rule-conflicts'

const rule = (over: Partial<MarginRule> & Pick<MarginRule, 'id' | 'name' | 'priority'>): MarginRule =>
  ({
    brand_id: null,
    revenue_group_id: null,
    cost_min: null,
    cost_max: null,
    is_active: true,
    ...over,
  }) as MarginRule

describe('findShadowedRules', () => {
  it('marks every rule behind a catch-all rule with a lower priority number', () => {
    const rules = [
      rule({ id: 'a', name: 'Kleinteile', priority: 10, cost_min: 0, cost_max: 10 }),
      rule({ id: 'b', name: 'Teile Standard', priority: 20, cost_min: 10, cost_max: 100 }),
      rule({ id: 'c', name: 'Gleiche Prio', priority: 10 }),
      rule({ id: 'd', name: 'Ohne Aufschlag', priority: 5 }),
    ]
    const shadowed = findShadowedRules(rules)
    expect([...shadowed.keys()].sort()).toEqual(['a', 'b', 'c'])
    expect(shadowed.get('a')?.name).toBe('Ohne Aufschlag')
  })

  it('keeps ranges that only touch at the exclusive bound apart', () => {
    const rules = [
      rule({ id: 'a', name: '0-10', priority: 10, cost_min: 0, cost_max: 10 }),
      rule({ id: 'b', name: '10-100', priority: 20, cost_min: 10, cost_max: 100 }),
    ]
    expect(findShadowedRules(rules).size).toBe(0)
  })

  it('ignores inactive rules, narrower earlier rules and other brands', () => {
    const rules = [
      rule({ id: 'a', name: 'Inaktiv', priority: 1, is_active: false }),
      rule({ id: 'b', name: 'Bosch', priority: 2, brand_id: 5 }),
      rule({ id: 'c', name: 'Alle', priority: 3 }),
      rule({ id: 'd', name: 'Conti', priority: 4, brand_id: 6 }),
    ]
    const shadowed = findShadowedRules(rules)
    expect([...shadowed.keys()]).toEqual(['d'])
    expect(shadowed.get('d')?.name).toBe('Alle')
  })

  it('uses list order as tie-break for equal priorities', () => {
    const rules = [
      rule({ id: 'a', name: 'Erste', priority: 10 }),
      rule({ id: 'b', name: 'Zweite', priority: 10 }),
    ]
    expect(findShadowedRules(rules).get('b')?.name).toBe('Erste')
  })
})

describe('findDuplicatePriorities', () => {
  it('returns priorities used more than once', () => {
    expect(findDuplicatePriorities([{ priority: 10 }, { priority: 5 }, { priority: 10 }])).toEqual(
      new Set([10]),
    )
  })
})

describe('isEmptyCostRange / isPriorityTaken', () => {
  it('flags min >= max only when both bounds are set', () => {
    expect(isEmptyCostRange(10, 10)).toBe(true)
    expect(isEmptyCostRange(100, 50)).toBe(true)
    expect(isEmptyCostRange(0, 10)).toBe(false)
    expect(isEmptyCostRange(null, 10)).toBe(false)
  })

  it('checks uniqueness only for a new or changed priority', () => {
    const list = [
      { id: 'a', priority: 10 },
      { id: 'b', priority: 10 },
    ]
    expect(isPriorityTaken(list, 10, null)).toBe(true)
    expect(isPriorityTaken(list, 10, list[0])).toBe(false)
    expect(isPriorityTaken(list, 10, { id: 'a', priority: 5 })).toBe(true)
    expect(isPriorityTaken(list, 7, null)).toBe(false)
  })
})

describe('nextFreePriority', () => {
  it('starts at 0 and then continues in steps of 10', () => {
    expect(nextFreePriority([])).toBe(0)
    expect(nextFreePriority([{ priority: 10 }, { priority: 25 }])).toBe(35)
  })
})
