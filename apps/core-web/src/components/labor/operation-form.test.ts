import { describe, expect, it } from 'vitest'
import { buildOperationPayload, EMPTY_OPERATION_FORM, parseOperationNumber } from './operation-form'

describe('operation form', () => {
  it('parses comma and dot decimals and rejects invalid input', () => {
    expect(parseOperationNumber('95,5')).toBe(95.5)
    expect(parseOperationNumber('105')).toBe(105)
    expect(parseOperationNumber('1,234')).toBeNull()
    expect(parseOperationNumber('abc')).toBeNull()
  })

  it('reports the first invalid field', () => {
    expect(buildOperationPayload(EMPTY_OPERATION_FORM)).toEqual({ ok: false, field: 'code' })
    const base = { ...EMPTY_OPERATION_FORM, code: 'BRK-003', description: 'Pads', aw: '1,5' }
    expect(buildOperationPayload({ ...base, rate: '0' })).toEqual({ ok: false, field: 'rate' })
    expect(buildOperationPayload({ ...base, aw: 'x', rate: '95' })).toEqual({ ok: false, field: 'aw' })
  })

  it('builds the payload', () => {
    const result = buildOperationPayload({ code: ' BRK-003 ', description: 'Pads', aw: '1,5', rate: '105', categoryId: '', isActive: true })
    expect(result).toEqual({
      ok: true,
      payload: { code: 'BRK-003', description: 'Pads', standardAw: 1.5, hourlyRate: 105, categoryId: undefined, isActive: true },
    })
  })

  it('sends the internal cost only when filled, clears a stored one and rejects unreadable text', () => {
    const base = { ...EMPTY_OPERATION_FORM, code: 'BRK-003', description: 'Pads', aw: '1', rate: '95' }
    expect(buildOperationPayload({ ...base, internalCost: '40,5' })).toMatchObject({ ok: true, payload: { internalCost: 40.5 } })
    expect(buildOperationPayload(base, true)).toMatchObject({ ok: true, payload: { internalCost: null } })
    expect(buildOperationPayload({ ...base, internalCost: 'x' })).toEqual({ ok: false, field: 'internalCost' })
  })
})

describe('operation form fixed price (AUT-4352)', () => {
  const base = { ...EMPTY_OPERATION_FORM, code: 'AU', description: 'Emissions test', aw: '0,5', rate: '95' }

  it('keeps free of charge apart from no fixed price', () => {
    expect(buildOperationPayload({ ...base, fixedPrice: '49,9' })).toMatchObject({
      ok: true,
      payload: { fixedPriceNet: 49.9, fixedPriceFollowsPriceGroup: false },
    })
    expect(buildOperationPayload({ ...base, fixedPrice: '0', fixedFollowsGroup: true })).toMatchObject({
      ok: true,
      payload: { fixedPriceNet: 0, fixedPriceFollowsPriceGroup: true },
    })
    const none = buildOperationPayload(base)
    expect(none.ok && none.payload).not.toHaveProperty('fixedPriceNet')
  })

  it('needs no time with a fixed price', () => {
    expect(buildOperationPayload({ ...base, aw: '', fixedPrice: '35' })).toMatchObject({ ok: true, payload: { standardAw: 0 } })
    expect(buildOperationPayload({ ...base, aw: '' })).toEqual({ ok: false, field: 'aw' })
  })

  it('removes a stored fixed price and rejects unreadable text', () => {
    expect(buildOperationPayload(base, false, true)).toMatchObject({ ok: true, payload: { fixedPriceNet: null } })
    expect(buildOperationPayload({ ...base, fixedPrice: 'x' })).toEqual({ ok: false, field: 'fixedPrice' })
  })
})
