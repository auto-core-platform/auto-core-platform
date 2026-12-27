import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import type { Customer, Invoice } from '@/api/types'
import { deSales } from '@/test/de-sales'
import { RecipientUidHint } from './RecipientUidHint'

vi.mock('@/components/tax-case/tax-free-totals', () => ({
  useTaxFreeTotals: (_invoice: unknown, totals: { tax: number; gross: number }) => totals,
}))

const invoice = { id: 'inv-1', recipient_uid_threshold_gross: '10000.00' } as Invoice
const company = { id: 'cust-1', type: 'COMPANY', vat_id: null } as Customer

const renderHint = (props: { invoice?: Invoice; customer?: Customer | null; gross?: number } = {}) =>
  render(
    <MemoryRouter>
      <RecipientUidHint
        invoice={props.invoice ?? invoice}
        customer={props.customer === undefined ? company : props.customer}
        totals={{ subtotal: 0, taxTotal: 0, total: props.gross ?? 10800 }}
      />
    </MemoryRouter>,
  )

describe('RecipientUidHint (AUT-3329)', () => {
  it('says that the UID is missing and links to the customer with the way back', () => {
    renderHint()

    expect(screen.getByRole('status')).toHaveTextContent(deSales.invoices.draft.recipientUidHint)
    const link = screen.getByRole('link', { name: deSales.invoices.draft.editCustomer })
    expect(link).toHaveAttribute('href', '/customers/cust-1?returnTo=%2Fsales%2Finvoices%2Finv-1%2Fedit')
    expect(link).toHaveClass('min-h-11')
  })

  it.each([
    ['the total is exactly the threshold', { gross: 10000 }],
    ['the company has a UID', { customer: { ...company, vat_id: 'ATU12345678' } }],
    ['the recipient is private', { customer: { ...company, type: 'PRIVATE' } as Customer }],
    ['no customer is picked', { customer: null }],
    ['the seller needs no UID', { invoice: { id: 'inv-1' } as Invoice }],
  ])('stays away when %s', (_case, props) => {
    renderHint(props)

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
