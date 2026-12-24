import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { formatIsoDateOnly } from '@/lib/format'
import { registerGermanUiForTests } from '@/test/german-ui'
import { BankInvoiceFacts, BankInvoiceLink } from './bank-invoice-facts'

registerGermanUiForTests()

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

const facts = (dueDate: string, outstandingAmount = '100.00') => ({
  customerName: 'Gerhard Moser',
  invoiceDate: day(-30),
  dueDate,
  outstandingAmount,
})

describe('BankInvoiceFacts (AUT-2918)', () => {
  afterEach(cleanup)

  it('shows customer, invoice date and due date, without red before the due day has passed', () => {
    const { container } = render(<BankInvoiceFacts invoice={facts(day(0))} />)
    expect(container).toHaveTextContent('Gerhard Moser')
    expect(container).toHaveTextContent(formatIsoDateOnly(day(-30)))
    expect(screen.getByText(new RegExp(`fällig ${formatIsoDateOnly(day(0))}`))).not.toHaveClass('text-destructive')
  })

  it('marks a passed due date red and says so', () => {
    render(<BankInvoiceFacts invoice={facts(day(-1))} />)
    expect(screen.getByText(new RegExp(`überfällig seit ${formatIsoDateOnly(day(-1))}`))).toHaveClass(
      'text-destructive',
    )
  })

  it('does not mark an invoice with nothing open as overdue', () => {
    render(<BankInvoiceFacts invoice={facts(day(-10), '0.00')} />)
    expect(screen.queryByText(/überfällig/)).not.toBeInTheDocument()
  })

  it.each([
    [false, '/sales/invoices/inv-1'],
    [true, '/purchase-bills/inv-1'],
  ])('links the number into a new tab (incoming bill: %s)', (isBill, href) => {
    render(
      <MemoryRouter>
        <BankInvoiceLink invoiceId="inv-1" invoiceNumber="RE-1" isBill={isBill} />
      </MemoryRouter>,
    )
    const link = screen.getByRole('link', { name: 'RE-1 in neuem Tab öffnen' })
    expect(link).toHaveAttribute('href', href)
    expect(link).toHaveAttribute('target', '_blank')
  })
})
