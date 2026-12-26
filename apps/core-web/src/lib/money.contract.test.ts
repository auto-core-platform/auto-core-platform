import { describe, expect, it } from 'vitest'
import { computeMoneyTotals, type MoneyGlobalDiscount, type MoneyLineInput } from './money'

/**
 * AUT-2632 contract: same fixtures and expected amounts as
 * `apps/core-api/src/invoices/invoice-money-contract.spec.ts`. Change both together.
 */
type Fixture = {
  name: string
  lines: MoneyLineInput[]
  global?: MoneyGlobalDiscount
  lineNets: number[]
  net: number
  tax: number
  gross: number
}

const line = (
  id: string,
  quantity: number,
  unitPrice: number,
  taxRate: number,
  discountType?: 'PERCENTAGE' | 'FLAT_AMOUNT',
  discountValue?: number,
): MoneyLineInput => ({ id, quantity, unitPrice, taxRate, discountType, discountValue })

const THIRDS = [line('a', 1, 33.33, 20), line('b', 1, 33.33, 20), line('c', 1, 33.34, 20)]

const FIXTURES: Fixture[] = [
  {
    name: '1.5 x 96.33 + 0.35 x 118.17',
    lines: [line('a', 1.5, 96.33, 20), line('b', 0.35, 118.17, 20)],
    lineNets: [144.5, 41.36],
    net: 185.86,
    tax: 37.17,
    gross: 223.03,
  },
  {
    name: 'line discounts in percent and fixed, mixed rates',
    lines: [
      line('a', 3, 19.99, 20, 'PERCENTAGE', 15),
      line('b', 2, 7.45, 20, 'FLAT_AMOUNT', 1),
      line('c', 1, 10.1, 10),
    ],
    lineNets: [50.97, 13.9, 10.1],
    net: 74.97,
    tax: 13.98,
    gross: 88.95,
  },
  {
    name: 'fixed global discount',
    lines: THIRDS,
    global: { type: 'FLAT_AMOUNT', value: 10 },
    lineNets: [30, 30, 30],
    net: 90,
    tax: 18,
    gross: 108,
  },
  {
    name: 'percent global discount with a cent to distribute',
    lines: THIRDS,
    global: { type: 'PERCENTAGE', value: 7.5 },
    lineNets: [30.83, 30.83, 30.84],
    net: 92.5,
    tax: 18.5,
    gross: 111,
  },
  {
    name: 'smooth amounts stay exact',
    lines: [line('a', 2, 10, 20), line('b', 1, 5.5, 20)],
    lineNets: [20, 5.5],
    net: 25.5,
    tax: 5.1,
    gross: 30.6,
  },
  {
    name: 'line and global discount together',
    lines: [line('a', 1.5, 96.33, 20, 'PERCENTAGE', 10), line('b', 0.35, 118.17, 13)],
    global: { type: 'PERCENTAGE', value: 5 },
    lineNets: [123.55, 39.29],
    net: 162.84,
    tax: 29.82,
    gross: 192.66,
  },
  {
    name: 'a gross-priced deduction line lowers the totals (AUT-4378)',
    lines: [line('a', 1, 200, 19), { ...line('b', 1, -20, 19), grossUnitPrice: -23.8 }],
    lineNets: [200, -20],
    net: 180,
    tax: 34.2,
    gross: 214.2,
  },
]

describe('money contract (web side, same fixtures as the server)', () => {
  it.each(FIXTURES)('$name', (fixture) => {
    const totals = computeMoneyTotals(fixture.lines, fixture.global)
    expect(totals.lineNetCents.map((cents) => cents / 100)).toEqual(fixture.lineNets)
    expect(totals.netCents / 100).toBe(fixture.net)
    expect(totals.taxCents / 100).toBe(fixture.tax)
    expect(totals.grossCents / 100).toBe(fixture.gross)
  })
})
