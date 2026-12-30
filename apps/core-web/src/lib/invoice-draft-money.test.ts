import { describe, expect, it } from 'vitest'
import type { DiscountType } from '@/api/types'
import CONTRACT from '../../../core-api/src/invoices/money.contract.json'
import { draftLineNet, draftMoneyTotals, type DraftMoneyLine } from './invoice-draft-money'

/** The examples the server is tested with (`invoice-money-contract.spec.ts`). */
type Example = {
  name: string
  lines: { id: string; quantity: number; unitPrice: number; taxRate: number; grossUnitPrice?: number; discountType?: DiscountType; discountValue?: number }[]
  documentDiscount?: { type: DiscountType; value: number }
  net: number
  vat: { rate: number; net: number; tax: number }[]
  rounding: number
  gross: number
}

const toDraftLine = (line: Example['lines'][number]): DraftMoneyLine => ({
  tempId: line.id,
  quantity: line.quantity,
  unit_price: line.unitPrice,
  tax_rate: line.taxRate,
  gross_unit_price: line.grossUnitPrice,
  line_discount_type: line.discountType,
  // The API sends decimals as text.
  line_discount_value: line.discountValue === undefined ? null : String(line.discountValue),
})

const line = (quantity: number, unit_price: number, tax_rate = 20, more: Partial<DraftMoneyLine> = {}): DraftMoneyLine => ({ quantity, unit_price, tax_rate, ...more })

/** Amounts in cents: net, VAT per rate, rounding of prices incl. VAT, gross. */
const amounts = (...input: Parameters<typeof draftMoneyTotals>) => {
  const { netCents, taxCents, grossCents, buckets } = draftMoneyTotals(...input)
  return { net: netCents, vat: Object.fromEntries(buckets.map(({ rate, taxCents: tax }) => [rate, tax])), rounding: grossCents - netCents - taxCents, gross: grossCents }
}

describe('draftMoneyTotals', () => {
  it.each(CONTRACT as Example[])('WHEN the draft is "$name" THEN it adds up as on the server', (example) => {
    const totals = draftMoneyTotals(example.lines.map(toDraftLine), example.documentDiscount)

    expect(totals.netCents / 100).toBe(example.net)
    expect(totals.buckets.map(({ rate, netCents, taxCents }) => ({ rate, net: netCents / 100, tax: taxCents / 100 }))).toEqual(example.vat)
    expect((totals.grossCents - totals.netCents - totals.taxCents) / 100).toBe(example.rounding)
    expect(totals.grossCents / 100).toBe(example.gross)
  })

  it.each<[string, Parameters<typeof draftMoneyTotals>, ReturnType<typeof amounts>]>([
    ['half a cent in the line and in the VAT', [[line(1.5, 3.63, 19)]], { net: 545, vat: { 19: 104 }, rounding: 0, gross: 649 }],
    ['two lines with different rates', [[line(2, 50), line(1, 30, 10)]], { net: 13000, vat: { 10: 300, 20: 2000 }, rounding: 0, gross: 15300 }],
    ['a line less 10 %', [[line(1, 49.95, 20, { line_discount_type: 'PERCENTAGE', line_discount_value: 10 })]], { net: 4495, vat: { 20: 899 }, rounding: 0, gross: 5394 }],
    [
      '10 % off the whole invoice over two rates',
      [[line(1, 100), line(1, 50, 10)], { type: 'PERCENTAGE', value: 10 }],
      { net: 13500, vat: { 10: 450, 20: 1800 }, rounding: 0, gross: 15750 },
    ],
    [
      'a fixed amount off the whole invoice over two rates',
      [[line(3, 49.99), line(1, 12.34, 10), line(0.5, 7.77, 10)], { type: 'FLAT_AMOUNT', value: 25 }],
      { net: 14120, vat: { 10: 138, 20: 2548 }, rounding: 0, gross: 16806 },
    ],
    ['a line priced incl. VAT', [[line(7, 29.17, 20, { gross_unit_price: 35 })]], { net: 20419, vat: { 20: 4084 }, rounding: -3, gross: 24500 }],
    ['lines that cancel each other out', [[line(1, 276.78), line(1, 20.08), line(1, -296.86)]], { net: 0, vat: { 20: 0 }, rounding: 0, gross: 0 }],
    ['no line', [[]], { net: 0, vat: {}, rounding: 0, gross: 0 }],
  ])('WHEN the draft has %s THEN every amount is exact to the cent', (_case, input, expected) => {
    expect(amounts(...input)).toEqual(expected)
  })

  it.each<[string, DraftMoneyLine]>([
    ['quantity', line(Number.NaN, 10)],
    ['price', line(1, Number.NaN)],
  ])('WHEN the %s of a line cannot be read THEN the line counts as 0 and the others stay', (_field, unreadable) => {
    expect(amounts([line(1, 10), unreadable])).toEqual({ net: 1000, vat: { 20: 200 }, rounding: 0, gross: 1200 })
  })

  it.each<[string, number | string | null]>([['empty', ''], ['missing', null], ['unreadable', Number.NaN]])('WHEN a discount is %s THEN nothing is taken off', (_case, value) => {
    const discounted = line(1, 10, 20, { line_discount_type: 'PERCENTAGE', line_discount_value: value })
    expect(draftLineNet(discounted)).toBe(10)
    expect(amounts([discounted], { type: 'FLAT_AMOUNT', value }).net).toBe(1000)
  })
})

describe('draftLineNet', () => {
  it.each<[string, DraftMoneyLine, number]>([
    ['1.5 x 3.63', line(1.5, 3.63, 19), 5.45],
    ['49.95 less 10 %', line(1, 49.95, 20, { line_discount_type: 'PERCENTAGE', line_discount_value: '10.00' }), 44.95],
    ['49.95 less 5.00', line(1, 49.95, 20, { line_discount_type: 'FLAT_AMOUNT', line_discount_value: 5 }), 44.95],
    ['a deduction', line(1, -296.86), -296.86],
  ])('WHEN the line is %s THEN its net is rounded to the cent', (_case, item, net) => {
    expect(draftLineNet(item)).toBe(net)
  })
})
