import { describe, expect, it } from 'vitest'
import { decideSearchEnter, looksLikePartNumber, normalizePartNumber } from './line-search-enter'

const part = (supplierPartNumber: string, oemNumber: string | null = null) => ({ supplierPartNumber, oemNumber })
const answer = (parts: ReturnType<typeof part>[], laborCount = 0, feeCount = 0) => ({ parts, laborCount, feeCount })

describe('decideSearchEnter', () => {
  it('adds the only hit when it is a part', () => {
    const only = part('OF-100')
    expect(decideSearchEnter('oil', answer([only]))).toEqual({ kind: 'add', part: only })
  })

  it('adds the exact number although longer numbers contain it', () => {
    const exact = part('4711')
    expect(decideSearchEnter('4711', answer([part('47110'), exact], 2))).toEqual({ kind: 'add', part: exact })
  })

  it('takes separators and the OEM number as the same number', () => {
    const exact = part('X1', '06A 115-561.B')
    expect(decideSearchEnter('06a115561b', answer([part('Y'), exact]))).toEqual({ kind: 'add', part: exact })
  })

  it('leaves the choice to the user for several hits or a single labor or fee', () => {
    expect(decideSearchEnter('filter', answer([part('A'), part('B')]))).toEqual({ kind: 'choose' })
    expect(decideSearchEnter('4711', answer([part('4711'), part('X', '4711')]))).toEqual({ kind: 'choose' })
    expect(decideSearchEnter('oil', answer([], 1))).toEqual({ kind: 'choose' })
    expect(decideSearchEnter('oil', answer([], 0, 1))).toEqual({ kind: 'choose' })
  })

  it('says that nothing was found', () => {
    expect(decideSearchEnter('xyz', answer([]))).toEqual({ kind: 'none' })
  })
})

describe('looksLikePartNumber', () => {
  it.each(['4711', '06A 115 561 B', 'OF-10023', '1K0.698.151'])('%s is a part number', (text) => {
    expect(looksLikePartNumber(text)).toBe(true)
  })
  it.each(['Ölwechsel', 'oil', 'Bremse vorne 2', '205/55 R16 Winterreifen', '12'])('%s is a description', (text) => {
    expect(looksLikePartNumber(text)).toBe(false)
  })
  it('compares numbers without separators', () => {
    expect(normalizePartNumber(' 1k0-698.151 ')).toBe('1K0698151')
  })
})
