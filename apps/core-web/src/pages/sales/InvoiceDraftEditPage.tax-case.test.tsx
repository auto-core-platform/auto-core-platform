import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { deSales } from '@/test/de-sales'
import InvoiceDraftEditPage from './InvoiceDraftEditPage'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const invoice = {
  id: 'inv-tax',
  status: 'DRAFT',
  sales_order_id: 'so-1',
  customer_id: 'cust-1',
  customer: { id: 'cust-1', type: 'COMPANY', company_name: 'Muster GmbH', email: 'a@example.com', address_country: 'DE' },
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  updatedAt: '2026-09-21T10:00:00.000Z',
  total_net: '100',
  total_tax: '20',
  total_gross: '120',
  items: [{ id: 'line-1', description: 'Brake pads', quantity: '1', unit_price: '100', tax_rate: '20', line_total: '100' }],
}
const AFTER_PICK = '2026-09-21T11:00:00.000Z'

const view = (taxCase: string, draftUpdatedAt: string) => ({
  taxCase,
  suggestion: 'IC_SUPPLY',
  options: [
    { taxCase: 'DOMESTIC', missing: [] },
    { taxCase: 'IC_SUPPLY', missing: [] },
  ],
  sellerVatId: 'ATU12345678',
  customerVatId: 'DE123456789',
  viesResult: null,
  viesCheckedOn: null,
  viesMissingConfirmed: false,
  proofPresent: false,
  draftUpdatedAt,
})

const respond = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const sent = (method: string, path: string) =>
  vi.mocked(fetchWithAuth).mock.calls.find(([url, init]) => init?.method === method && String(url).includes(path))

describe('InvoiceDraftEditPage tax case (AUT-3330)', () => {
  it('WHEN a tax case is picked THEN saving and issuing build on the version of that save', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
      const path = String(url)
      if (path.endsWith('/tax-case')) {
        return respond(init?.method === 'PUT' ? view('IC_SUPPLY', AFTER_PICK) : view('DOMESTIC', invoice.updatedAt))
      }
      if (path.endsWith('/finalize')) return respond({ ...invoice, status: 'FINALIZED', invoice_number: 'RE-1' })
      if (path.includes('/sales-orders/')) return respond({ id: 'so-1', status: 'CONFIRMED' })
      if (path.includes('/invoices/inv-tax')) return respond(invoice)
      return respond([])
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/sales/invoices/inv-tax/edit']}>
          <Routes>
            <Route path="/sales/invoices/:id/edit" element={<InvoiceDraftEditPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const select = await screen.findByRole('combobox', { name: deSales.taxCase.title })
    fireEvent.change(select, { target: { value: 'IC_SUPPLY' } })
    await waitFor(() => expect(select).toHaveValue('IC_SUPPLY'))
    await waitFor(() => expect(select).toBeEnabled())

    fireEvent.click(screen.getByRole('button', { name: deSales.invoices.draft.finalize }))
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: deSales.invoiceEditor.finalizeDialog.confirm }),
    )

    await waitFor(() => expect(sent('PUT', '/finalize') ?? sent('POST', '/finalize')).toBeTruthy())
    expect(JSON.parse(String(sent('PUT', '/tax-case')![1]!.body))).toMatchObject({ expectedUpdatedAt: invoice.updatedAt })
    expect(JSON.parse(String(sent('PATCH', '/invoices/inv-tax')![1]!.body))).toMatchObject({ expectedUpdatedAt: AFTER_PICK })
  })
})
