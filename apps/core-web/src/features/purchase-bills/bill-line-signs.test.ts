import { describe, expect, it } from 'vitest'
import {
  buildDiscountLine,
  discountTaxGroups,
  isTotalNotPositive,
  lineQuantityIssue,
  netCents,
  parseLineQuantity,
  signedLineErrorKey,
} from './bill-line-signs'
import { serverBillTotals } from './bill-utils'
import type { BillLine } from './types'

const line = (over: Partial<BillLine> = {}): BillLine => ({
  tempId: 'l1',
  source: 'manual',
  description: 'Teil',
  quantity: 1,
  unitCost: 100,
  taxRate: 20,
  taxCode: 'DOMESTIC',
  ...over,
})

describe('parseLineQuantity (AUT-3263)', () => {
  it.each([
    ['-1', -1],
    ['−3', -3],
    ['2,5', 2.5],
    ['2.5', 2.5],
  ])('reads %s as %d without dropping the sign or the decimals', (text, value) => {
    expect(parseLineQuantity(text)).toBe(value)
  })

  it.each(['-', '', '1,2,3', 'x'])('rejects %j', (text) => {
    expect(parseLineQuantity(text)).toBeNull()
  })
})

describe('lineQuantityIssue (AUT-3263)', () => {
  it('allows a minus only without order reference', () => {
    expect(lineQuantityIssue(line({ quantity: -1 }))).toBeNull()
    expect(lineQuantityIssue(line({ quantity: -1, purchaseOrderItemId: 'po-1' }))).toBe('minusWithOrder')
  })

  it.each([
    ['', 0, 'required'],
    ['-', 0, 'unreadable'],
    ['0', 0, 'zero'],
  ] as const)('names the problem of %j', (quantityText, quantity, issue) => {
    expect(lineQuantityIssue(line({ quantityText, quantity }))).toBe(issue)
  })
})

describe('netCents rounds once, half away from zero (AUT-3263)', () => {
  it.each([
    [0.333, 15.09, 502],
    [-0.5, 10.01, -501],
    [0.5, 10.01, 501],
  ])('%d x %d is %d cents', (quantity, unitCost, cents) => {
    expect(netCents({ quantity, unitCost })).toBe(cents)
  })

  it('gives the header net of a saved bill the same cents', () => {
    const totals = serverBillTotals({ total_amount: '-6.01', lines: [{ quantity: '-0.5', unit_price: '10.01' }] })
    expect(totals).toEqual({ subtotal: -5.01, taxTotal: -1, grandTotal: -6.01 })
  })
})

describe('total must stay above 0 (AUT-3263)', () => {
  it('blocks a bill that minus lines bring to 0 or below', () => {
    const lines = [line(), line({ quantity: -1 })]
    expect(isTotalNotPositive(lines)).toBe(true)
    expect(signedLineErrorKey(lines)).toBe('purchaseBills.form.totalNotPositive')
    expect(signedLineErrorKey([line(), line({ quantity: -1, unitCost: 5 })])).toBeNull()
  })

  it('leaves a new bill without prices and without minus lines alone', () => {
    expect(isTotalNotPositive([line({ unitCost: 0 })])).toBe(false)
  })
})

describe('buildDiscountLine (AUT-3263)', () => {
  const lines = [line(), line({ taxRate: 10, unitCost: 40 }), line({ quantity: -1, unitCost: 10 })]
  const [twenty, ten] = discountTaxGroups(lines)

  it('takes a percent of the positive positions with the chosen VAT rate only', () => {
    expect(discountTaxGroups(lines).map((group) => [group.taxRate, group.baseCents])).toEqual([
      [20, 10000],
      [10, 4000],
    ])
    expect(buildDiscountLine(lines, ten, 'percent', '5')).toEqual({
      issue: null,
      line: { quantity: -1, unitCost: 2, taxRate: 10, taxCode: 'DOMESTIC' },
    })
  })

  it('counts an unset export rate as 19 % for IG and RC, and keeps 7 % apart (AUT-3263)', () => {
    const ig = { taxRate: 0, taxCode: 'INTRA_COMMUNITY' } as const
    const mixed = [line({ ...ig, exportTaxRate: 19 }), line(ig), line({ ...ig, exportTaxRate: 7 })]
    expect(discountTaxGroups(mixed).map((group) => [group.exportTaxRate, group.baseCents])).toEqual([
      [19, 20000],
      [7, 10000],
    ])
    expect(discountTaxGroups([line(), line({ exportTaxRate: 19 })])).toHaveLength(1)
  })

  it('takes a typed amount', () => {
    expect(buildDiscountLine(lines, twenty, 'amount', '5,50')).toMatchObject({ line: { unitCost: 5.5 } })
  })

  it.each([
    ['percent', '', 'required'],
    ['percent', '-5', 'unreadable'],
    ['percent', '101', 'percentTooHigh'],
    ['amount', 'abc', 'unreadable'],
    ['amount', '500', 'totalNotPositive'],
  ] as const)('refuses %s %j', (mode, text, issue) => {
    expect(buildDiscountLine(lines, twenty, mode, text)).toEqual({ issue })
  })

  it('needs a priced position first', () => {
    expect(buildDiscountLine([], undefined, 'percent', '5')).toEqual({ issue: 'noPositions' })
  })
})
