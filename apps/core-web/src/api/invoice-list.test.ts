import { describe, expect, it } from 'vitest'
import { parseSearchAmount, splitInvoiceStatusFilter } from './invoice-list'

describe('parseSearchAmount', () => {
  it.each([
    ['1068', '1068.00'],
    ['1068.00', '1068.00'],
    ['1068,00', '1068.00'],
    ['1.068,00', '1068.00'],
    ['1.068', '1068.00'],
    ['12,5', '12.50'],
    ['W-12345AB', null],
    ['2026-0007', null],
    ['1.2.3', null],
  ])('WHEN the search is %s THEN the exact amount is %s', (search, amount) => {
    expect(parseSearchAmount(search)).toBe(amount)
  })
})

describe('splitInvoiceStatusFilter', () => {
  const split = (value: string) => splitInvoiceStatusFilter([{ field: 'status', value }])

  it.each(['draft', 'DRAFT', 'Draft'])('WHEN the status is %s THEN it is the known DRAFT filter and nothing is unknown', (value) => {
    expect(split(value)).toMatchObject({ known: ['DRAFT'], unknown: [], chipValue: 'DRAFT', single: 'DRAFT' })
  })

  it('WHEN the status is bogus THEN it stays unknown and no filter is applied', () => {
    expect(split('bogus')).toMatchObject({ known: [], unknown: ['bogus'], chipValue: undefined, single: undefined })
  })

  it('WHEN the same status is given in two cases THEN it is applied once', () => {
    expect(split('draft,DRAFT')).toMatchObject({ known: ['DRAFT'], single: 'DRAFT' })
  })

  it('WHEN known and unknown values are mixed THEN only the known ones are normalised and applied', () => {
    expect(split('draft,Bogus,paid')).toMatchObject({ known: ['DRAFT', 'PAID'], unknown: ['Bogus'] })
  })
})

describe('splitInvoiceStatusFilter UNSENT (AUT-3332)', () => {
  it('WHEN the status is unsent THEN it is a known filter', () => {
    expect(splitInvoiceStatusFilter([{ field: 'status', value: 'unsent' }])).toMatchObject({ known: ['UNSENT'], unknown: [] })
  })
})
