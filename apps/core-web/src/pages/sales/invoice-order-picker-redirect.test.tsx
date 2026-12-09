import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Navigate, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import { deSales } from '@/test/de-sales'
import InvoiceListPage from './InvoiceListPage'
import { INVOICE_ORDER_PICKER_STATE } from './invoice-order-picker-state'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ claims: { role: 'ADMIN' } }) }))

const empty = { ok: true, status: 200, json: async () => ({ data: [], meta: { total: 0, page: 1, pageSize: 20, pageCount: 1 } }) } as Response

beforeEach(() => {
  vi.mocked(fetchWithAuth).mockResolvedValue(empty)
})

describe('invoice order picker route', () => {
  it('redirects the old route to the invoice list with the order picker open', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <SavedViewsProvider userKey="test-user">
          <MemoryRouter initialEntries={['/sales/invoices/new']} useTransitions={false}>
            <Routes>
              <Route path="/sales/invoices" element={<InvoiceListPage />} />
              <Route path="/sales/invoices/new" element={<Navigate to="/sales/invoices" replace state={INVOICE_ORDER_PICKER_STATE} />} />
            </Routes>
          </MemoryRouter>
        </SavedViewsProvider>
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('dialog', { name: deSales.invoices.picker.title })).toBeInTheDocument()
    expect(await screen.findByTestId('invoice-picker-empty')).toBeInTheDocument()
  })
})
