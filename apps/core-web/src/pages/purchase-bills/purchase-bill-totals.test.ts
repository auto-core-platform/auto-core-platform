import { describe, expect, it } from 'vitest'
import { purchaseBillLineAmounts, purchaseBillTotals } from './purchase-bill-totals'

const line = (over: Record<string, unknown>) =>
    ({ id: 'l', description: 'x', quantity: '12', unit_price: '53.00', tax_rate: 20, line_total: '763.20', ...over }) as never

describe('purchase-bill-totals (AUT-1532)', () => {
    it('WHEN 12 x 53,00 at 20 % THEN net 636,00, VAT 127,20, gross 763,20', () => {
        expect(purchaseBillLineAmounts(line({}))).toEqual({ net: 636, tax: 127.2, gross: 763.2 })
    })

    it('WHEN lines have two rates THEN VAT is grouped per rate and sums to the total', () => {
        const totals = purchaseBillTotals({
            total_amount: '873.20',
            lines: [line({}), line({ quantity: '1', unit_price: '100.00', tax_rate: 10, line_total: '110.00' })],
        })
        expect(totals.buckets).toEqual([
            { rate: 20, net: 636, tax: 127.2 },
            { rate: 10, net: 100, tax: 10 },
        ])
        expect(totals).toMatchObject({ net: 736, tax: 137.2, gross: 873.2 })
    })

    it('WHEN there are no lines THEN totals are zero without buckets', () => {
        expect(purchaseBillTotals({ total_amount: '0.00', lines: [] })).toEqual({ net: 0, tax: 0, gross: 0, rounding: 0, buckets: [] })
    })
})
