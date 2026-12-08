import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import deFinance from '../../../../../locales/de/finance.json'
import LegacyOpenItemsPage from './LegacyOpenItemsPage'

const session = vi.hoisted(() => ({ role: 'ADMIN' as FixtureRole }))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
  useRetryAccess: vi.fn(),
}))

const ITEM = {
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
}

/** Two pages of a 3-item snapshot; the customer options always list every customer. */
function listPage(page: number, total = 3) {
  return {
    as_of: '2026-11-01',
    items: [ITEM],
    page,
    page_size: 2,
    total,
    totals: { remaining_amount: '88.00', by_customer: [] },
    customers: [
      { customer_id: 'c1', customer_name: 'Muster GmbH' },
      { customer_id: 'c2', customer_name: 'Beta GmbH' },
    ],
  }
}

/** Stands in for Enter on a Cmd+K hit: same route, new query. */
function OpenFromSearch() {
  const navigate = useNavigate()
  return (
    <button type='button' onClick={() => navigate('/finance/legacy-open-items?docNo=OLD-001')}>
      open hit
    </button>
  )
}

function renderPage(initialEntry = '/') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <OpenFromSearch />
        <LegacyOpenItemsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('LegacyOpenItemsPage', () => {
  beforeEach(() => {
    session.role = 'ADMIN'
    vi.mocked(fetchWithAuth).mockReset()
  })
  afterEach(cleanup)

  it('pages through the snapshot and returns to page 1 when a filter changes', async () => {
    vi.mocked(fetchWithAuth).mockImplementation((url) =>
      Promise.resolve(new Response(JSON.stringify(listPage(String(url).includes('page=2') ? 2 : 1)))),
    )
    renderPage()
    expect(await screen.findByTestId('legacy-open-items-page')).toHaveTextContent('Seite 1 von 2')
    fireEvent.click(screen.getByRole('button', { name: deFinance.legacyOpenItems.nextPage }))
    await waitFor(() => expect(screen.getByTestId('legacy-open-items-page')).toHaveTextContent('Seite 2 von 2'))
    expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/finance/legacy-open-items?page=2&pageSize=50')

    fireEvent.click(
      screen.getByRole('button', {
        name: deFinance.legacyOpenItems.overdueOnly,
      }),
    )
    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/finance/legacy-open-items?page=1&pageSize=50&overdue=true'),
    )
  })

  it('filters on the document number of the URL and clears it again', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(listPage(1, 1))))
    renderPage('/finance/legacy-open-items?docNo=OLD-001')
    await screen.findAllByTestId('legacy-open-item-row')
    expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/finance/legacy-open-items?page=1&pageSize=50&docNo=OLD-001')
    expect(screen.getByRole('button', { name: deFinance.legacyOpenItems.clearDocNo })).toHaveTextContent('Beleg OLD-001')

    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(listPage(1, 3))))
    fireEvent.click(screen.getByRole('button', { name: deFinance.legacyOpenItems.clearDocNo }))
    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/finance/legacy-open-items?page=1&pageSize=50'),
    )
    expect(screen.queryByRole('button', { name: deFinance.legacyOpenItems.clearDocNo })).not.toBeInTheDocument()
  })

  it('resets page and filters when a search hit opens the list that is already open', async () => {
    vi.mocked(fetchWithAuth).mockImplementation((url) =>
      Promise.resolve(new Response(JSON.stringify(listPage(String(url).includes('page=2') ? 2 : 1)))),
    )
    renderPage('/finance/legacy-open-items')
    await screen.findByTestId('legacy-open-items-page')
    fireEvent.click(screen.getByRole('button', { name: deFinance.legacyOpenItems.nextPage }))
    await waitFor(() => expect(screen.getByTestId('legacy-open-items-page')).toHaveTextContent('Seite 2 von 2'))
    fireEvent.click(screen.getByRole('button', { name: deFinance.legacyOpenItems.overdueOnly }))
    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/finance/legacy-open-items?page=1&pageSize=50&overdue=true'),
    )

    fireEvent.click(screen.getByRole('button', { name: 'open hit' }))
    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/finance/legacy-open-items?page=1&pageSize=50&docNo=OLD-001'),
    )
    expect(screen.getByRole('button', { name: deFinance.legacyOpenItems.overdueOnly })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('hides the pager when everything fits on one page', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(listPage(1, 1))))
    renderPage()
    await screen.findAllByTestId('legacy-open-item-row')
    expect(screen.queryByTestId('legacy-open-items-page')).not.toBeInTheDocument()
  })

  it('refuses a role without access', () => {
    session.role = 'SALES'
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(listPage(1))))
    renderPage()
    expect(screen.getByText(deFinance.legacyOpenItems.forbidden)).toBeInTheDocument()
  })
})
