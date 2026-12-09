import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { PurchaseInvoice } from '@/api/types'
import { PurchaseBillSummaryCard } from './PurchaseBillSummaryCard'

registerGermanUiForTests()

const bill = (vendor: Record<string, unknown>) =>
  ({
    id: 'pb-1',
    status: 'POSTED',
    vendor_invoice_number: 'ER-1537',
    vendor: { name: 'Mahle Filter', ...vendor },
    invoice_date: '2026-12-08T00:00:00.000Z',
    due_date: '2027-01-07T00:00:00.000Z',
    total_amount: '1000.00',
    paid_amount: '0.00',
    open_amount: '1000.00',
    lines: [],
  }) as unknown as PurchaseInvoice

describe('PurchaseBillSummaryCard Skonto (AUT-1537)', () => {
  it('shows Skonto deadline, percent and amount for a vendor with Skonto', () => {
    render(<PurchaseBillSummaryCard invoice={bill({ payment_term_days: 30, skonto_days: 14, skonto_percent: '2.00' })} />)

    expect(screen.getByTestId('bill-skonto-hint')).toHaveTextContent(/Skonto bis 22\.12\.2026: 2 % = .*20,00/)
  })

  it('shows no Skonto line for a vendor without Skonto', () => {
    render(<PurchaseBillSummaryCard invoice={bill({})} />)

    expect(screen.queryByTestId('bill-skonto-hint')).not.toBeInTheDocument()
  })
})
