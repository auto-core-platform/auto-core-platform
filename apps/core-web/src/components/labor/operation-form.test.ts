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
