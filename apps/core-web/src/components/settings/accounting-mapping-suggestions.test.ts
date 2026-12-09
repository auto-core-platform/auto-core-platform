import { describe, expect, it } from 'vitest'

import type { AccountingMappingRule, SourceCategoryDefinition } from '@/api/site-admin'

import {
  applySuggestedRevenueAccounts,
  countApplicableSuggestions,
  findCategoriesWithoutAccount,
} from './accounting-mapping-suggestions'

const cat = (key: string, suggested: string | null): SourceCategoryDefinition => ({
  key,
  label: key,
  taxMode: 'STANDARD',
  taxRate: '20.00',
  suggestedRevenueAccount: suggested,
})

const rule = (key: string, revenueAccount: string): AccountingMappingRule => ({
  sourceCategoryKey: key,
  sourceCategoryLabel: key,
  taxMode: 'STANDARD',
  taxRate: '20.00',
  revenueAccount,
  taxTreatment: 'automatic',
  buKey: null,
})

describe('accounting mapping suggestions', () => {
  const categories = [cat('a', '4000'), cat('b', '4099'), cat('c', null), cat('d', '4001')]

  it('fills only empty accounts and keeps entered values', () => {
    const result = applySuggestedRevenueAccounts(categories, [rule('a', '4711'), rule('b', ' ')])
    const byKey = Object.fromEntries(result.map((r) => [r.sourceCategoryKey, r.revenueAccount]))
    expect(byKey).toEqual({ a: '4711', b: '4099', d: '4001' })
  })

  it('lists categories without account and counts applicable suggestions', () => {
    const rules = [rule('a', '4711')]
    expect(findCategoriesWithoutAccount(categories, rules).map((c) => c.key)).toEqual(['b', 'c', 'd'])
    expect(countApplicableSuggestions(categories, rules)).toBe(2)
  })

  it('reports nothing to apply when all are filled or no suggestions exist', () => {
    expect(countApplicableSuggestions([cat('c', null)], [])).toBe(0)
    expect(findCategoriesWithoutAccount([cat('a', '4000')], [rule('a', '4000')])).toEqual([])
  })
})
