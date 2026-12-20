import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as salesApi from '@/api/sales'
import type { Invoice } from '@/api/types'
import InvoiceDetailPage from './InvoiceDetailPage'

const useInvoiceSettlement = vi.fn((_id: string | undefined) => ({ data: undefined }))
const switchSite = vi.fn().mockResolvedValue({})
let mySites = [
  { id: 'wien', name: 'Wien' },
  { id: 'graz', name: 'Graz' },
]

vi.mock('@/api/sales')
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ACCOUNTING') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'wien' } }) }))
vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: mySites }),
  useSetActiveSite: () => ({ mutateAsync: switchSite, isPending: false }),
}))
vi.mock('@/api/useInvoiceSettlement', () => ({
  useInvoiceSettlement: (id: string | undefined) => useInvoiceSettlement(id),
  useRecordSettlement: () => ({ mutate: vi.fn(), isPending: false }),
  useReconcileSettlement: () => ({ mutate: vi.fn(), isPending: false }),
  useCancelFiscalReceipt: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('@/api/useCreditNotes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/useCreditNotes')>()),
  useInvoiceCreditContext: () => ({ data: undefined }),
}))
const useWorkshopOrder = vi.fn((_id: string) => ({ data: undefined, isLoading: false, error: null }))
vi.mock('@/api/workshop', () => ({ useWorkshopOrder: (id: string) => useWorkshopOrder(id) }))
vi.mock('@/api/sales-orders', () => ({ useSalesOrder: () => ({ data: undefined }) }))
vi.mock('@/api/invoices', () => ({ fetchInvoicePdfGenerationError: vi.fn().mockResolvedValue(null) }))

const customer = { id: 'c1', type: 'PRIVATE' as const, first_name: 'Ada', last_name: 'Lovelace', email: 'a@x.at' }

function renderInvoice(siteId: string, siteName: string) {
  const invoice = {
    id: 'inv-1',
    status: 'FINALIZED',
    customer_id: customer.id,
    customer,
    date: '2026-01-15T00:00:00.000Z',
    due_date: '2026-01-29T00:00:00.000Z',
    total_net: '100.00',
    total_tax: '20.00',
    total_gross: '120.00',
    items: [],
    invoice_number: 'RE-2026-0063',
    workshop_order_id: 'wo-1',
    workshop_order: { order_number: 'WO-GRAZ-1' },
    site_id: siteId,
    site: { name: siteName },
  } as unknown as Invoice
  vi.mocked(salesApi.useInvoice).mockReturnValue({ data: invoice, isLoading: false, isError: false, error: null } as never)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/sales/invoices/inv-1']}>
        <Routes>
          <Route path="/sales/invoices/:id" element={<InvoiceDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('InvoiceDetailPage at another site (AUT-2848)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mySites = [
      { id: 'wien', name: 'Wien' },
      { id: 'graz', name: 'Graz' },
    ]
  })
  afterEach(cleanup)

  it('shows the site, offers the switch and makes no site-bound reads', () => {
    renderInvoice('graz', 'Graz')
    expect(screen.getByTestId('invoice-site-badge')).toHaveTextContent('Graz')
    expect(screen.getByTestId('invoice-other-site-notice')).toHaveTextContent('Gehört zu Graz')
    expect(screen.queryByRole('button', { name: 'Überweisung erfassen' })).toBeNull()
    expect(useInvoiceSettlement).not.toHaveBeenCalledWith('inv-1')
    expect(useWorkshopOrder).not.toHaveBeenCalledWith('wo-1')
    expect(screen.getByRole('link', { name: 'WO-GRAZ-1' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Zu Graz wechseln' }))
    expect(switchSite).toHaveBeenCalledWith('graz')
  })

  it('names the site without a switch when the member has no access to it', () => {
    mySites = [{ id: 'wien', name: 'Wien' }]
    renderInvoice('linz', 'Linz')
    expect(screen.getByTestId('invoice-other-site-notice')).toHaveTextContent('Kein Zugriff auf den Standort')
    expect(screen.queryByRole('button', { name: /wechseln/ })).toBeNull()
  })

  it('keeps the normal settlement flow for an invoice of the active site', () => {
    renderInvoice('wien', 'Wien')
    expect(screen.queryByTestId('invoice-other-site-notice')).toBeNull()
    expect(useInvoiceSettlement).toHaveBeenCalledWith('inv-1')
    expect(screen.queryByRole('button', { name: /wechseln/ })).toBeNull()
  })
})
