import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Invoice } from '@/api/types'
import { DocumentTotalsBar } from '@/components/document/DocumentTotalsBar'
import { useInvoiceTotals } from './use-invoice-totals'

const base = {
  id: 'inv-1',
  status: 'ISSUED',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_breakdown: [{ rate: '20', net: '100.00', tax: '20.00' }],
  credited_amount: '0.00',
  customer_credit_amount: '0.00',
} as unknown as Invoice

function Bar({ invoice }: { invoice: Invoice }) {
  return <DocumentTotalsBar {...useInvoiceTotals(invoice)} primaryAction={null} />
}

/** Label and amount of every line of the bar, in reading order. */
function barOf(amounts: Partial<Invoice>): string[] {
  render(<Bar invoice={{ ...base, ...amounts }} />)
  const lines = screen.getByTestId('document-totals').querySelectorAll('dl > div')
  return [...lines].map((line) => [...line.children].map((cell) => cell.textContent).join(' ').replace(/\u00a0/g, ' '))
}

const GROSS_SPLIT = ['Netto € 100,00', 'USt 20 % € 20,00']

describe('invoice totals after a credit note (AUT-4453)', () => {
  afterEach(cleanup)

  it('partial credit: gross − credited − paid = open', () => {
    const bar = barOf({ credited_amount: '40.00', paid_amount: '80.00', outstanding_amount: '0.00' })
    expect(bar).toEqual([...GROSS_SPLIT, 'Brutto € 120,00', 'Gutgeschrieben -€ 40,00', 'Bezahlt € 80,00', 'Offen € 0,00'])
  })

  it('partial credit without a payment leaves the rest open', () => {
    const bar = barOf({ credited_amount: '40.00', paid_amount: '0.00', outstanding_amount: '80.00' })
    expect(bar).toEqual([...GROSS_SPLIT, 'Brutto € 120,00', 'Gutgeschrieben -€ 40,00', 'Offen € 80,00'])
  })

  it('full credit: nothing is open', () => {
    const bar = barOf({ credited_amount: '120.00', paid_amount: '0.00', outstanding_amount: '0.00' })
    expect(bar).toEqual([...GROSS_SPLIT, 'Brutto € 120,00', 'Gutgeschrieben -€ 120,00', 'Offen € 0,00'])
  })

  it('overpayment: no open amount, the notice of the page names the credit', () => {
    const bar = barOf({ credited_amount: '40.00', paid_amount: '120.00', outstanding_amount: '0.00', customer_credit_amount: '40.00' })
    expect(bar).toEqual([...GROSS_SPLIT, 'Gutgeschrieben -€ 40,00', 'Bezahlt € 120,00', 'Brutto € 120,00'])
  })

  it.each([
    ['partly', { paid_amount: '0.00', outstanding_amount: '72.00', written_off_amount: '48.00' }, ['Brutto € 120,00', 'Ausgebucht € 48,00', 'Offen € 72,00']],
    ['fully', { paid_amount: '0.00', outstanding_amount: '0.00', written_off_amount: '120.00' }, ['Brutto € 120,00', 'Ausgebucht € 120,00', 'Offen € 0,00']],
    ['rest paid', { paid_amount: '72.00', outstanding_amount: '0.00', written_off_amount: '48.00' }, ['Brutto € 120,00', 'Bezahlt € 72,00', 'Ausgebucht € 48,00', 'Offen € 0,00']],
  ])('written off %s: the lines add up to what is open', (_, amounts, rest) => {
    expect(barOf(amounts)).toEqual([...GROSS_SPLIT, ...rest])
  })

  it.each([
    ['nothing paid', { paid_amount: '0.00', outstanding_amount: '120.00' }, ['Brutto € 120,00']],
    ['partly paid', { paid_amount: '50.00', outstanding_amount: '70.00' }, ['Brutto € 120,00', 'Bezahlt € 50,00', 'Offen € 70,00']],
    ['paid', { paid_amount: '120.00', outstanding_amount: '0.00' }, ['Bezahlt € 120,00', 'Brutto € 120,00']],
  ])('no credit note, %s: the bar has no credited line', (_, amounts, rest) => {
    expect(barOf(amounts)).toEqual([...GROSS_SPLIT, ...rest])
  })
})
