import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { deSales } from '@/test/de-sales'
import { NewInvoiceButton } from './InvoiceOrderPickerDialog'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))

const http = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response
const customer = { id: 'c1', type: 'PRIVATE', first_name: 'Anna', last_name: 'Pichler' }
const order = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  order_number: `SO-2026-${id}`,
  status: 'COMPLETED',
  customer_id: 'c1',
  customer,
  vehicle: { plate: 'W-123AB' },
  createdAt: '2026-03-01T10:00:00.000Z',
  items: [],
  ...extra,
})
const page = (data: unknown[]) => http(200, { data, meta: { total: data.length, page: 1, pageSize: 20, pageCount: 1 } })

const submit = vi.fn()
const navigate = vi.fn()

vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<typeof import('react-router-dom')>('react-router-dom')),
  useNavigate: () => navigate,
}))

function renderPicker() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <NewInvoiceButton submit={submit} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: deSales.invoices.list.newInvoice }))
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('InvoiceOrderPickerDialog', () => {
  it('lists only completed orders and creates the draft on pick', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(page([order('4')]))
    renderPicker()

    const pick = await screen.findByRole('button', { name: /SO-2026-4/ })
    expect(pick).toHaveTextContent(deSales.invoices.picker.create)
    expect(pick).toHaveTextContent('Anna Pichler')
    expect(pick).toHaveTextContent('W-123AB')
    expect(String(vi.mocked(fetchWithAuth).mock.calls[0][0])).toContain('status=COMPLETED')
    fireEvent.click(pick)
    expect(submit).toHaveBeenCalledWith({ orderId: '4', customerName: 'Anna Pichler' })
  })

  it('offers "Entwurf öffnen" for an order that already has an invoice', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(page([order('5', { invoice: { id: 'inv-1', invoice_number: null } })]))
    renderPicker()

    const pick = await screen.findByRole('button', { name: new RegExp(deSales.invoices.picker.openDraft) })
    fireEvent.click(pick)
    expect(navigate).toHaveBeenCalledWith('/sales/invoices/inv-1/edit')
    expect(submit).not.toHaveBeenCalled()
  })

  it('searches by customer or order number on the server', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(page([order('4')]))
    renderPicker()
    await screen.findByRole('button', { name: /SO-2026-4/ })

    fireEvent.change(screen.getByRole('searchbox', { name: deSales.invoices.picker.searchPlaceholder }), {
      target: { value: 'Pichler' },
    })
    await waitFor(() =>
      expect(vi.mocked(fetchWithAuth).mock.calls.some(([url]) => String(url).includes('search=Pichler'))).toBe(true),
    )
  })

  it('shows the empty state with a link to the order list and the workshop hint', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(page([]))
    renderPicker()

    expect(await screen.findByText(deSales.invoices.picker.empty)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: deSales.invoices.picker.openOrders })).toHaveAttribute('href', '/sales-orders')
    expect(screen.getByRole('link', { name: deSales.invoices.picker.workshopLink })).toHaveAttribute('href', '/workshop/orders')
  })

  it('shows an error when the orders cannot be loaded', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(http(500, {}))
    renderPicker()

    expect(await screen.findByTestId('invoice-picker-error')).toHaveTextContent(deSales.invoices.picker.loadFailed)
  })
})
