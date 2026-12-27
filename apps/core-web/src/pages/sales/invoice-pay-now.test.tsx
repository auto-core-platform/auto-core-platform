import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toAccess } from '@/access/access'
import type { Invoice } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import InvoiceDetailPage from './invoice-detail-page-content'

let invoice: Invoice
vi.mock('@/components/finance/dunning/record-section', () => ({ InvoiceDunningSection: () => null }))
vi.mock('@/api/sales', () => ({ useInvoice: () => ({ data: invoice, isPending: false, isLoading: false, isError: false }) }))
vi.mock('@/api/useCreditNotes', () => ({ useInvoiceCreditContext: () => ({ data: undefined }) }))
vi.mock('@/api/useInvoiceSettlement', () => ({ useInvoiceSettlement: () => ({ data: undefined }) }))
vi.mock('@/access/use-access', () => ({
  useAccess: () => toAccess({ permissions: [], uiProfile: 'STANDARD', permissionsVersion: 'v1' }),
}))
vi.mock('@/hooks/usePdfDownload', () => ({ usePdfDownload: () => ({ download: vi.fn(), isLoading: false }) }))
vi.mock('./use-invoice-site', () => ({ useInvoiceSite: () => ({ isOtherSite: true }) }))
vi.mock('./InvoiceDetailHeader', () => ({ InvoiceDetailHeader: () => null }))
vi.mock('./InvoiceOtherSiteNotice', () => ({ InvoiceOtherSiteNotice: () => null }))
vi.mock('./InvoiceLineItemsCard', () => ({ InvoiceLineItemsCard: () => null }))
vi.mock('./InvoiceHandoverCard', () => ({ InvoiceHandoverCard: () => null }))
vi.mock('./invoice-info-links', () => ({
  InvoiceCustomerRow: () => null,
  InvoiceOriginOrderRow: () => null,
  InvoiceVehicleRow: () => null,
}))

const NOTICE = 'Sofort fällig – Zahlung erfassen.'

function show(overrides: Partial<Invoice>) {
  invoice = {
    id: 'inv-1',
    customer: { type: 'PRIVATE', first_name: 'Ada', last_name: 'Lovelace' },
    items: [],
    status: 'FINALIZED',
    date: '2026-12-01T00:00:00.000Z',
    due_date: '2026-12-01T00:00:00.000Z',
    outstanding_amount: '119.00',
    payment_terms: { days: 0 },
    ...overrides,
  } as unknown as Invoice
  render(
    <MemoryRouter>
      <InvoiceDetailPage />
    </MemoryRouter>,
  )
}

registerGermanUiForTests()

describe('invoice of a customer who pays immediately (AUT-4520)', () => {
  afterEach(cleanup)

  it('asks for the payment while the invoice is open', () => {
    show({})
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
  })

  it('does not ask for an on-account invoice', () => {
    show({ payment_terms: { days: 14 } as Invoice['payment_terms'] })
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
  })

  it('does not ask once the invoice is paid', () => {
    show({ status: 'PAID', outstanding_amount: '0.00' })
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
  })
})
