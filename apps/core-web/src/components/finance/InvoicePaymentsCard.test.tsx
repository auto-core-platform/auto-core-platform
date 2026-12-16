import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { InvoicePaymentsCard } from './InvoicePaymentsCard'
import deFinance from '../../../../../locales/de/finance.json'

import type { BankPaymentHistoryItem, SettlementResponse } from '@/api/useInvoiceSettlement'

const withPayments = (bankPayments: BankPaymentHistoryItem[]): SettlementResponse => ({
  invoiceId: 'inv-1', invoiceStatus: 'PAID', payment: null, bankPayments,
})

describe('InvoicePaymentsCard (AUT-2633)', () => {
  it('lists date, amount, source, internal reference and status per payment, reversed included', () => {
    render(
      <InvoicePaymentsCard
        settlement={withPayments([
          { id: 'p1', method: 'BANK_TRANSFER', status: 'SETTLED', amount: '40.00', currency: 'EUR', bookingDate: '2026-12-01', reference: 'BNK-REF-1' },
          { id: 'p2', method: 'BANK_TRANSFER', status: 'REVERSED', amount: '80.00', currency: 'EUR', bookingDate: '2026-12-02', reference: 'BNK-REF-2' },
        ])}
      />,
    )
    expect(screen.getByText(deFinance.settlement.payments.title)).toBeInTheDocument()
    const rows = screen.getAllByTestId('invoice-payment-row')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('BNK-REF-1')).toBeInTheDocument()
    expect(within(rows[0]).getByText(deFinance.settlement.payments.booked)).toBeInTheDocument()
    expect(within(rows[0]).getByText(/40,00/)).toBeInTheDocument()
    expect(within(rows[1]).getByText(deFinance.settlement.payments.reversed)).toBeInTheDocument()
  })

  it('shows a reversed cash payment with its method as Storno (AUT-2542)', () => {
    render(
      <InvoicePaymentsCard
        settlement={withPayments([
          { id: 'p3', method: 'CASH', status: 'REVERSED', amount: '120.00', currency: 'EUR', bookingDate: null, reference: null },
        ])}
      />,
    )
    const [row] = screen.getAllByTestId('invoice-payment-row')
    expect(within(row).getByText(deFinance.settlement.methodCash)).toBeInTheDocument()
    expect(within(row).getByText(deFinance.settlement.payments.reversed)).toBeInTheDocument()
  })

  it('renders no card without settlement data (no read right)', () => {
    const { container } = render(<InvoicePaymentsCard settlement={undefined} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders no card without payments', () => {
    const { container } = render(<InvoicePaymentsCard settlement={withPayments([])} />)
    expect(container).toBeEmptyDOMElement()
  })
})
