import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Invoice } from '@/api/types'
import deEnums from '../../../../../locales/de/enums.json'
import { deSales } from '@/test/de-sales'
import { InvoiceStatusBadge, showInvoiceStatusBadge } from './InvoiceStatusBadge'

const badge = (invoice: Pick<Invoice, 'status' | 'paid_amount' | 'outstanding_amount' | 'credited_amount'>) => render(<InvoiceStatusBadge invoice={invoice} />)

describe('InvoiceStatusBadge', () => {
  it.each(['FINALIZED', 'ISSUED'] as const)('%s with an open balance reads Offen', (status) => {
    badge({ status, paid_amount: '0.00', outstanding_amount: '19900.00' })
    expect(screen.getByText(deSales.invoices.paymentState.open)).toBeInTheDocument()
  })

  it.each(['FINALIZED', 'ISSUED'] as const)('%s without balance data reads Offen', (status) => {
    badge({ status, paid_amount: undefined, outstanding_amount: undefined })
    expect(screen.getByText(deSales.invoices.paymentState.open)).toBeInTheDocument()
  })

  it('a fully credited invoice (nothing paid, nothing open) reads Gutgeschrieben, not Abgeschlossen', () => {
    badge({ status: 'FINALIZED', paid_amount: '0.00', outstanding_amount: '0.00', credited_amount: '120.00' })
    expect(screen.getByText(deSales.invoices.paymentState.credited)).toBeInTheDocument()
    expect(screen.queryByText('Abgeschlossen')).not.toBeInTheDocument()
  })

  it('a settled issued invoice without any credit reads Offen, not Gutgeschrieben', () => {
    badge({ status: 'ISSUED', paid_amount: '0.00', outstanding_amount: '0.00', credited_amount: '0.00' })
    expect(screen.getByText(deSales.invoices.paymentState.open)).toBeInTheDocument()
  })

  it('a settled issued invoice reads Bezahlt', () => {
    badge({ status: 'ISSUED', paid_amount: '120.00', outstanding_amount: '0.00', credited_amount: '120.00' })
    expect(screen.getByText(deEnums.status.PAID)).toBeInTheDocument()
  })

  it('keeps the own label of other statuses', () => {
    badge({ status: 'DRAFT', paid_amount: undefined, outstanding_amount: undefined })
    expect(screen.getByText(deEnums.status.DRAFT)).toBeInTheDocument()
  })

  it.each(['FINALIZED', 'ISSUED'] as const)('%s partly paid hides the Offen badge, unpaid keeps it', (status) => {
    expect(showInvoiceStatusBadge({ status, paid_amount: '20.00', outstanding_amount: '37.00' })).toBe(false)
    expect(showInvoiceStatusBadge({ status, paid_amount: '0.00', outstanding_amount: '57.00' })).toBe(true)
    expect(showInvoiceStatusBadge({ status, paid_amount: undefined, outstanding_amount: undefined })).toBe(true)
  })

  it.each(['FINALIZED', 'ISSUED'] as const)('AUT-4237: %s with a written-off rest reads Ausgebucht, neither Offen nor Bezahlt', (status) => {
    render(<InvoiceStatusBadge invoice={{ status, paid_amount: '20.00', outstanding_amount: '0.00', payment_state: 'WRITTEN_OFF' }} />)
    expect(screen.getByText(deSales.invoices.paymentState.writtenOff)).toBeInTheDocument()
    expect(screen.queryByText(deEnums.status.PAID)).not.toBeInTheDocument()
    expect(screen.queryByText(deSales.invoices.paymentState.open)).not.toBeInTheDocument()
  })
})
