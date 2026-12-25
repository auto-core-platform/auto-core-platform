import { describe, expect, it } from 'vitest'

import { emptyRule, moveRule, rulesToPayload, ruleToForm } from './rule-form'

const named = (key: string, patch: Partial<ReturnType<typeof emptyRule>> = {}) => ({
  ...emptyRule(key),
  name: key,
  ...patch,
})

describe('price rule form', () => {
  it('numbers the rules in their shown order and reads decimal commas', () => {
    const payload = rulesToPayload([named('b', { discount: '12,5' }), named('a', { markup: '30' })])

    expect(payload?.map((rule) => [rule.name, rule.sequence, rule.discount_percent, rule.markup_percent])).toEqual([
      ['b', 10, 12.5, 0],
      ['a', 20, 0, 30],
    ])
  })

  it.each([
    ['no name', named('', { name: ' ' })],
    ['price list basis without a list', named('x', { basis: 'PRICE_LIST' })],
    ['a number that is none', named('x', { discount: 'abc' })],
  ])('refuses a rule with %s', (_case, rule) => {
    expect(rulesToPayload([rule])).toBeNull()
  })

  it('keeps the id and the imported revenue group of a stored rule', () => {
    const stored = {
      id: 'rule-1',
      sequence: 10,
      name: 'Stored',
      basis: 'SALES_PRICE' as const,
      revenue_group_id: 4,
    }

    expect(rulesToPayload([ruleToForm(stored)])).toEqual([
      expect.objectContaining({ id: 'rule-1', revenue_group_id: 4 }),
    ])
  })

  it('moves a rule and leaves the ends where they are', () => {
    const rules = [named('a'), named('b')]

    expect(moveRule(rules, 1, -1).map((rule) => rule.key)).toEqual(['b', 'a'])
    expect(moveRule(rules, 0, -1).map((rule) => rule.key)).toEqual(['a', 'b'])
  })
})
