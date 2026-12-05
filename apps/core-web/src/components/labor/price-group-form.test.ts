import { describe, expect, it } from 'vitest'
import { buildPriceGroupPayload, EMPTY_PRICE_GROUP_FORM, parsePriceGroupRate } from './price-group-form'

describe('price group form', () => {
  it.each([
    ['95,50', 95.5],
    ['95.5', 95.5],
    ['0', 0],
    [' 120 ', 120],
  ])('parses %s', (input, expected) => {
    expect(parsePriceGroupRate(input)).toBe(expected)
  })

  it.each(['', '-1', 'abc', '1,234', '1e3'])('rejects %s', (input) => {
    expect(parsePriceGroupRate(input)).toBeNull()
  })

  it('builds a trimmed payload', () => {
    expect(buildPriceGroupPayload({ code: ' A ', name: ' Name ', rate: '10,5', isActive: false })).toEqual({
      ok: true,
      payload: { code: 'A', name: 'Name', hourly_rate: 10.5, is_active: false },
    })
  })

  it('names the first invalid field', () => {
    expect(buildPriceGroupPayload(EMPTY_PRICE_GROUP_FORM)).toEqual({ ok: false, field: 'code' })
    expect(buildPriceGroupPayload({ ...EMPTY_PRICE_GROUP_FORM, code: 'A' })).toEqual({ ok: false, field: 'name' })
    expect(buildPriceGroupPayload({ ...EMPTY_PRICE_GROUP_FORM, code: 'A', name: 'N' })).toEqual({ ok: false, field: 'rate' })
  })
})
