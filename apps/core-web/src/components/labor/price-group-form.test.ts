import { describe, expect, it } from 'vitest'
import { buildPriceGroupPayload, changedRate, EMPTY_PRICE_GROUP_FORM, parsePriceGroupRate } from './price-group-form'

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
    expect(
      buildPriceGroupPayload({
        code: ' A ',
        name: ' Name ',
        rate: '10,5',
        validFrom: '',
        isActive: false,
      }),
    ).toEqual({
      ok: true,
      payload: { code: 'A', name: 'Name', hourly_rate: 10.5, is_active: false },
    })
  })

  it('names the first invalid field', () => {
    expect(buildPriceGroupPayload(EMPTY_PRICE_GROUP_FORM)).toEqual({
      ok: false,
      field: 'code',
    })
    expect(buildPriceGroupPayload({ ...EMPTY_PRICE_GROUP_FORM, code: 'A' })).toEqual({ ok: false, field: 'name' })
    expect(
      buildPriceGroupPayload({
        ...EMPTY_PRICE_GROUP_FORM,
        code: 'A',
        name: 'N',
      }),
    ).toEqual({ ok: false, field: 'rate' })
  })

  const group = {
    id: 'g1',
    code: 'FLOTTE',
    name: 'Flotte',
    hourly_rate: 112.5,
    rates: [],
    is_active: true,
    created_at: '',
    updated_at: '',
  }
  const edited = {
    code: 'FLOTTE',
    name: 'Flotte',
    rate: '120',
    validFrom: '2027-01-01',
    isActive: true,
  }

  it('sends valid_from only when the rate of an existing group changes', () => {
    expect(buildPriceGroupPayload(edited, group)).toEqual({
      ok: true,
      payload: {
        code: 'FLOTTE',
        name: 'Flotte',
        hourly_rate: 120,
        is_active: true,
        valid_from: '2027-01-01',
      },
    })
    expect(buildPriceGroupPayload({ ...edited, rate: '112,50' }, group)).toEqual({
      ok: true,
      payload: {
        code: 'FLOTTE',
        name: 'Flotte',
        hourly_rate: 112.5,
        is_active: true,
      },
    })
    expect(buildPriceGroupPayload(edited)).toEqual({
      ok: true,
      payload: {
        code: 'FLOTTE',
        name: 'Flotte',
        hourly_rate: 120,
        is_active: true,
      },
    })
  })

  it('knows the changed rate', () => {
    expect(changedRate(edited, group)).toBe(120)
    expect(changedRate({ ...edited, rate: 'x' }, group)).toBeNull()
    expect(changedRate(edited, null)).toBeNull()
  })
})
