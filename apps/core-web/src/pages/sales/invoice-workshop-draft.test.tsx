import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { Invoice } from '@/api/types'
import { useWorkshopOrder } from '@/api/workshop'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { isWorkshopDraft } from '@/features/actions/invoice-actions'
import { findPageStep } from '@/test/page-steps'
import InvoiceDetailPage from './invoice-detail-page-content'

vi.mock('@/api/workshop', () => ({ useWorkshopOrder: vi.fn() }))
let role: 'SALES' | 'TECH' = 'SALES'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))
let shown: Invoice
vi.mock('@/api/sales', () => ({ useInvoice: () => ({ data: shown, isPending: false, error: null }) }))
vi.mock('@/api/useCreditNotes', () => ({ useInvoiceCreditContext: () => ({ data: undefined }) }))
vi.mock('@/api/useInvoiceSettlement', () => ({ useInvoiceSettlement: () => ({ data: undefined }) }))
vi.mock('./InvoiceSide', () => ({ InvoiceSide: () => null }))

let mockOtherSite = false
vi.mock('./use-invoice-site', () => ({ useInvoiceSite: () => ({ isOtherSite: mockOtherSite }) }))

const draft = {
  id: 'inv-1',
  status: 'DRAFT',
  workshop_order_id: 'wo-1',
  customer: { type: 'PRIVATE', first_name: 'Ada', last_name: 'Lovelace' },
  items: [],
} as unknown as Invoice

function renderPage(invoice: Invoice = draft) {
  shown = invoice
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/sales/invoices/inv-1']}>
        <Routes>
          <Route path="/sales/invoices/:id" element={<InvoiceDetailPage />} />
          <Route path="/workshop/orders/:id" element={<div>Order page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  role = 'SALES'
  mockOtherSite = false
})

describe('draft invoice of a workshop order', () => {
  it('shows the order number and opens the order from the main button', () => {
    vi.mocked(useWorkshopOrder).mockReturnValue({ data: { order_number: 'WO-2026-0005' } } as never)
    renderPage()
    expect(screen.getByRole('link', { name: 'WO-2026-0005' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Im Werkstattauftrag ausstellen' }))
    expect(screen.getByText('Order page')).toBeInTheDocument()
  })

  it('names no number while the order is unavailable, but keeps the way to it', () => {
    vi.mocked(useWorkshopOrder).mockReturnValue({ data: undefined } as never)
    renderPage()
    expect(screen.getByRole('link', { name: '–' })).toHaveAttribute('href', '/workshop/orders/wo-1')
    expect(screen.getByRole('button', { name: 'Im Werkstattauftrag ausstellen' })).toBeInTheDocument()
  })

  it('hides the step for roles without workshop order access', async () => {
    role = 'TECH'
    vi.mocked(useWorkshopOrder).mockReturnValue({ data: undefined } as never)
    renderPage()
    expect(await findPageStep(ENTITY_ACTION_IDS.invoiceOpenWorkshopOrder)).toBeNull()
  })

  it('AUT-2848: at another site it reads no order and shows the number from the invoice', () => {
    mockOtherSite = true
    vi.mocked(useWorkshopOrder).mockClear()
    vi.mocked(useWorkshopOrder).mockReturnValue({ data: undefined } as never)
    renderPage({ ...draft, workshop_order: { order_number: 'WO-GRAZ-1' } } as Invoice)
    expect(screen.getByRole('link', { name: 'WO-GRAZ-1' })).toBeInTheDocument()
    expect(useWorkshopOrder).toHaveBeenCalledWith('')
  })

  it('applies only to workshop drafts', () => {
    expect(isWorkshopDraft(draft)).toBe(true)
    expect(isWorkshopDraft({ ...draft, status: 'FINALIZED' } as Invoice)).toBe(false)
    expect(isWorkshopDraft({ ...draft, workshop_order_id: null } as Invoice)).toBe(false)
  })
})
