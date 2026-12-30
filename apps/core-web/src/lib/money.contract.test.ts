import { describe, expect, it } from 'vitest'
import CONTRACT from '../../../core-api/src/invoices/money.contract.json'
import {
  computeMoneyTotals,
  lineNetBeforeGlobalDiscount,
  roundedLineNet,
  roundMoney,
  sumRoundedLineNets,
  type MoneyGlobalDiscount,
  type MoneyLineInput,
} from './money'

/** AUT-4788: the same file the server spec reads (`invoice-money-contract.spec.ts`). */
type Fixture = {
  name: string
  lines: MoneyLineInput[]
  documentDiscount?: MoneyGlobalDiscount
  lineNets: number[]
  net: number
  vat: { rate: number; net: number; tax: number }[]
  rounding: number
  gross: number
}

const FIXTURES = CONTRACT as Fixture[]

describe('money contract (web side, same file as the server)', () => {
  it.each(FIXTURES)('$name', (fixture) => {
    const totals = computeMoneyTotals(fixture.lines, fixture.documentDiscount)

    expect(totals.lineNetCents.map((cents) => cents / 100)).toEqual(fixture.lineNets)
    expect(
      totals.buckets.map((bucket) => ({ rate: bucket.rate, net: bucket.netCents / 100, tax: bucket.taxCents / 100 })),
    ).toEqual(fixture.vat)
    expect(totals.netCents / 100).toBe(fixture.net)
    expect((totals.grossCents - totals.netCents - totals.taxCents) / 100).toBe(fixture.rounding)
    expect(totals.grossCents / 100).toBe(fixture.gross)
  })

  it.each(FIXTURES)('one line net for every function: $name', (fixture) => {
    expect(fixture.lines.map((line) => roundMoney(lineNetBeforeGlobalDiscount(line)))).toEqual(
      fixture.lines.map(roundedLineNet),
    )
  })

  it('previews a line percentage over 100 as 100', () => {
    const line: MoneyLineInput = {
      id: 'a',
      quantity: 1,
      unitPrice: 100,
      taxRate: 20,
      discountType: 'PERCENTAGE',
      discountValue: 101,
    }

    expect(lineNetBeforeGlobalDiscount(line)).toBe(0)
    expect(roundedLineNet(line)).toBe(0)
    expect(computeMoneyTotals([line]).grossCents).toBe(0)
  })

  it.each(FIXTURES.filter((fixture) => !fixture.documentDiscount))('rounded line net and their sum: $name', (fixture) => {
    expect(fixture.lines.map(roundedLineNet)).toEqual(fixture.lineNets)
    expect(sumRoundedLineNets(fixture.lines)).toBe(fixture.net)
  })
})
