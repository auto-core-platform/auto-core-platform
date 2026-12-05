import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import deFinance from '../../../../../locales/de/finance.json'
import LegacyOpenItemsPage from './LegacyOpenItemsPage'

const session = vi.hoisted(() => ({ role: 'ADMIN' as string }))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { activeRole: session.role } }),
}))

const LIST = {
  as_of: '2026-11-01',
  items: [
    {
      id: 'oi-1',
      customer_id: 'c1',
      customer_name: 'Muster GmbH',
      doc_type: 'INVOICE',
      doc_no: 'OLD-001',
      doc_date: '2026-09-30',
      due_date: '2026-10-14',
      currency: 'EUR',
      original_amount: '120.00',
      remaining_amount: '70.00',
      overdue: true,
    },
    {
      id: 'oi-2',
      customer_id: 'c1',
      customer_name: 'Muster GmbH',
      doc_type: 'CREDIT_MEMO',
      doc_no: 'OLD-C01',
      doc_date: '2026-09-30',
      due_date: null,
      currency: 'EUR',
      original_amount: '-12.00',
      remaining_amount: '-12.00',
      overdue: false,
    },
  ],
  totals: {
    remaining_amount: '58.00',
    by_customer: [{ customer_id: 'c1', customer_name: 'Muster GmbH', count: 2, remaining_amount: '58.00' }],
  },
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <LegacyOpenItemsPage />
    </QueryClientProvider>,
  )
}

describe('LegacyOpenItemsPage', () => {
  beforeEach(() => {
    session.role = 'ADMIN'
    vi.mocked(fetchWithAuth).mockReset()
  })
  afterEach(cleanup)

  it('lists the items with total, unknown due date and overdue badge', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(LIST)))
    renderPage()
    expect(await screen.findAllByTestId('legacy-open-item-row')).toHaveLength(2)
    expect(screen.getByTestId('legacy-open-items-total')).toHaveTextContent(/58/)
    expect(screen.getAllByText(deFinance.legacyOpenItems.overdue).length).toBeGreaterThan(0)
    expect(screen.getAllByText(deFinance.legacyOpenItems.dueUnknown).length).toBeGreaterThan(0)
  })

  it('requests only overdue items when the overdue filter is on', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(LIST)))
    renderPage()
    await screen.findAllByTestId('legacy-open-item-row')
    fireEvent.click(screen.getByRole('button', { name: deFinance.legacyOpenItems.overdueOnly }))
    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/finance/legacy-open-items?overdue=true'),
    )
  })

  it('shows the empty state', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      new Response(JSON.stringify({ as_of: null, items: [], totals: { remaining_amount: '0.00', by_customer: [] } })),
    )
    renderPage()
    expect(await screen.findByText(deFinance.legacyOpenItems.empty)).toBeInTheDocument()
  })

  it('shows an error state when loading fails', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}', { status: 500 }))
    renderPage()
    expect(await screen.findByText(deFinance.legacyOpenItems.loadFailed)).toBeInTheDocument()
  })

  it('refuses a role without access', () => {
    session.role = 'SALES'
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(LIST)))
    renderPage()
    expect(screen.getByText(deFinance.legacyOpenItems.forbidden)).toBeInTheDocument()
  })
})
