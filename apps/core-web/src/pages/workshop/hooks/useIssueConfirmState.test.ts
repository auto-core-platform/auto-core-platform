import { describe, expect, it } from 'vitest'
import type { Invoice } from '@/api/types'
import { resolveIssueDialogTotals } from './useIssueConfirmState'

const client = { discount: 5, net: 100, tax: 20, gross: 120 }
const invoice = (totals: Partial<Invoice>) => totals as Invoice

describe('resolveIssueDialogTotals (AUT-2423)', () => {
  // Scenario 1: small materials/fees added by the backend are in the invoice totals.
  it('uses the invoice totals instead of the order-line totals', () => {
    const result = resolveIssueDialogTotals(
      invoice({ total_net: '112.50', total_tax: '22.50', total_gross: '135.00' }),
      client,
    )
    expect(result).toEqual({ discount: 5, net: 112.5, tax: 22.5, gross: 135 })
  })

  // Scenario 2: split invoice shows only the part being issued.
  it('shows the totals of the (partial) invoice being issued', () => {
    const result = resolveIssueDialogTotals(
      invoice({ total_net: '40.00', total_tax: '8.00', total_gross: '48.00' }),
      client,
    )
    expect([result.net, result.tax, result.gross]).toEqual([40, 8, 48])
  })

  // Scenario 3: stale draft shows what will be issued, not the order.
  it('shows the stale draft totals, not the order totals', () => {
    const result = resolveIssueDialogTotals(
      invoice({ total_net: '80.00', total_tax: '16.00', total_gross: '96.00' }),
      { discount: 0, net: 200, tax: 40, gross: 240 },
    )
    expect(result.gross).toBe(96)
  })

  // Scenario 4 / anti-criterion: no hard-coded 20 %: 0 % and 10 % lines.
  it('takes the VAT from total_tax for 0 % and 10 % lines', () => {
    const zero = resolveIssueDialogTotals(
      invoice({ total_net: '100.00', total_tax: '0.00', total_gross: '100.00' }),
      client,
    )
    expect(zero.tax).toBe(0)
    const ten = resolveIssueDialogTotals(
      invoice({ total_net: '100.00', total_tax: '10.00', total_gross: '110.00' }),
      client,
    )
    expect([ten.tax, ten.gross]).toEqual([10, 110])
  })

  it('falls back to the client totals while the invoice is not loaded', () => {
    expect(resolveIssueDialogTotals(undefined, client)).toEqual(client)
    expect(resolveIssueDialogTotals(invoice({}), client)).toEqual(client)
  })
})
