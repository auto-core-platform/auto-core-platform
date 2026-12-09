import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { deSales } from '@/test/de-sales'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InvoiceBacklogPanel } from './InvoiceBacklogPanel'

registerGermanUiForTests()

const mockNavigate = vi.fn()
const mockAccess = vi.fn()

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => mockAccess() }))
vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<typeof import('react-router-dom')>('react-router-dom')),
  useNavigate: () => mockNavigate,
}))

const fetchMock = vi.mocked(fetchWithAuth)
const copy = deSales.invoices.list.backlog

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))

const backlog = {
  total: 2,
  sales_order_total: 1,
  workshop_order_total: 1,
  sales_orders: [{ id: 'so-1', order_number: 'SO-2026-4', customer_name: 'Muster GmbH', completed_at: '2026-03-01T10:00:00.000Z' }],
  workshop_orders: [{ id: 'wo-1', order_number: 'WO-2026-0005', customer_name: 'Eva Test', completed_at: '2026-03-02T10:00:00.000Z' }],
}

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <InvoiceBacklogPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mockAccess.mockReturnValue({ permissions: new Set(['invoice.read', 'sales.order.invoice', 'workshop.order.invoice']) })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('InvoiceBacklogPanel (AUT-1594)', () => {
  it('shows the count and one row per completed order without invoice', async () => {
    fetchMock.mockImplementation(() => json(backlog))
    renderPanel()
    const title = await screen.findByTestId('invoice-backlog-title')
    expect(title.textContent).toBe('Abzurechnen (2)')
    expect(screen.getByTestId('invoice-backlog-row-SO-2026-4').textContent).toContain('Muster GmbH')
    expect(screen.getByTestId('invoice-backlog-row-WO-2026-0005').textContent).toContain('Eva Test')
    expect(screen.getAllByRole('button', { name: copy.createInvoice })).toHaveLength(2)
  })

  it('creates the invoice for a sales order and opens the draft', async () => {
    fetchMock.mockImplementation((url) =>
      String(url).includes('create-invoice') ? json({ id: 'inv-9' }) : json(backlog),
    )
    renderPanel()
    const row = await screen.findByTestId('invoice-backlog-row-SO-2026-4')
    fireEvent.click(row.querySelector('button') as HTMLElement)
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/sales/invoices/inv-9/edit'))
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain('/api/sales-orders/so-1/create-invoice')
  })

  it('creates the invoice for a workshop order', async () => {
    fetchMock.mockImplementation((url) =>
      String(url).includes('create-invoice') ? json({ id: 'inv-7' }) : json(backlog),
    )
    renderPanel()
    const row = await screen.findByTestId('invoice-backlog-row-WO-2026-0005')
    fireEvent.click(row.querySelector('button') as HTMLElement)
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/sales/invoices/inv-7/edit'))
  })

  it('renders nothing when no order is waiting for an invoice', async () => {
    fetchMock.mockImplementation(() =>
      json({ ...backlog, total: 0, sales_order_total: 0, workshop_order_total: 0, sales_orders: [], workshop_orders: [] }),
    )
    renderPanel()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByTestId('invoice-backlog')).toBeNull()
  })

  it('shows an error with retry when the backlog cannot be loaded', async () => {
    fetchMock.mockImplementation(() => json({ message: 'boom' }, 500))
    renderPanel()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(copy.loadFailed)
    fetchMock.mockImplementation(() => json(backlog))
    fireEvent.click(screen.getByRole('button', { name: copy.retry }))
    await waitFor(() => expect(screen.getByTestId('invoice-backlog-title').textContent).toBe('Abzurechnen (2)'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('hides the create buttons without the invoice permissions', async () => {
    mockAccess.mockReturnValue({ permissions: new Set(['invoice.read']) })
    fetchMock.mockImplementation(() => json(backlog))
    renderPanel()
    await screen.findByTestId('invoice-backlog')
    expect(screen.queryByRole('button', { name: copy.createInvoice })).toBeNull()
  })
})
