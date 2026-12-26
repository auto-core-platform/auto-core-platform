import { render as baseRender, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { PurchaseInvoice } from '@/api/types'
import { PurchaseBillSummaryCard } from './PurchaseBillSummaryCard'

registerGermanUiForTests()

const render = (ui: React.ReactElement) => baseRender(<MemoryRouter>{ui}</MemoryRouter>)

// Deadline far in the future so the "today" check does not make the test time dependent.
const bill = (overrides: Record<string, unknown>) =>
  ({
    id: 'pb-1',
    status: 'POSTED',
    vendor_invoice_number: 'ER-1537',
    vendor: { name: 'Mahle Filter' },
    invoice_date: '2099-12-08T00:00:00.000Z',
    due_date: '2100-01-07T00:00:00.000Z',
    skonto_deadline: '2099-12-22T00:00:00.000Z',
    skonto_percent: '2.50',
    total_amount: '1000.00',
    paid_amount: '0.00',
    open_amount: '1000.00',
    lines: [],
    ...overrides,
  }) as unknown as PurchaseInvoice

describe('PurchaseBillSummaryCard Skonto (AUT-1537)', () => {
  it('shows the stored Skonto deadline, German percent and amount', () => {
    render(<PurchaseBillSummaryCard invoice={bill({})} />)

    expect(screen.getByTestId('bill-skonto-hint')).toHaveTextContent(/Skonto bis 22\.12\.2099: 2,5 % = .*25,00/)
  })

  it.each([
    ['saved before the snapshot', { skonto_deadline: null, skonto_percent: null }],
    ['paid', { status: 'PAID' }],
    ['past its deadline', { skonto_deadline: '2020-01-01T00:00:00.000Z' }],
  ])('shows no Skonto line for a bill %s', (_label, overrides) => {
    render(<PurchaseBillSummaryCard invoice={bill(overrides)} />)

    expect(screen.queryByTestId('bill-skonto-hint')).not.toBeInTheDocument()
  })
})

describe('PurchaseBillSummaryCard status after a counter-entry (AUT-2878)', () => {
  it.each([
    ['Korrigiert', { reversals: [{ id: 'rev-1' }] }],
    ['Gegenbuchung', { reverses_invoice_id: 'pb-0' }],
    ['Offen', {}],
  ])('reads "%s"', (label, overrides) => {
    render(<PurchaseBillSummaryCard invoice={bill(overrides)} />)

    expect(screen.getByText(label)).toBeInTheDocument()
  })
})

describe('PurchaseBillSummaryCard posting date (AUT-4613)', () => {
  it('shows a posting date that differs from the bill date', () => {
    render(<PurchaseBillSummaryCard invoice={bill({ posting_date: '2099-12-31T00:00:00.000Z' })} />)

    expect(screen.getByText('Buchungsdatum')).toBeInTheDocument()
    expect(screen.getByText('31.12.2099')).toBeInTheDocument()
  })

  it.each([
    ['an old bill without one', null],
    ['one on the bill date', '2099-12-08T00:00:00.000Z'],
  ])('shows nothing extra for %s', (_label, posting_date) => {
    render(<PurchaseBillSummaryCard invoice={bill({ posting_date })} />)

    expect(screen.queryByText('Buchungsdatum')).not.toBeInTheDocument()
  })
})
