import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import deFinance from '../../../../../locales/de/finance.json'
import LegacyOpenItemsPage from './LegacyOpenItemsPage'
import { LegacyOpenItemCustomerCombobox } from '@/components/finance/legacy-open-items-inputs'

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

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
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

  it('sends the trimmed search once typing pauses and returns to page 1', async () => {
    vi.mocked(fetchWithAuth).mockImplementation((url) =>
      Promise.resolve(new Response(JSON.stringify(listPage(String(url).includes('page=2') ? 2 : 1)))),
    )
    renderPage()
    await screen.findByTestId('legacy-open-items-page')
    fireEvent.click(screen.getByRole('button', { name: deFinance.legacyOpenItems.nextPage }))
    await waitFor(() => expect(screen.getByTestId('legacy-open-items-page')).toHaveTextContent('Seite 2 von 2'))
    fireEvent.change(screen.getByRole('searchbox', { name: deFinance.legacyOpenItems.search }), {
      target: { value: ' RE-A-1001 ' },
    })
    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/finance/legacy-open-items?page=1&pageSize=50&search=RE-A-1001'),
    )
  })

  it('narrows the customer filter by typing a name part and filters by the pick', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(listPage(1, 1))))
    renderPage()
    await screen.findAllByTestId('legacy-open-item-row')
    fireEvent.click(screen.getByRole('combobox', { name: deFinance.legacyOpenItems.customerFilter }))
    fireEvent.change(screen.getByPlaceholderText(deFinance.legacyOpenItems.customerSearchPlaceholder), {
      target: { value: 'eta' },
    })
    expect(screen.queryByRole('option', { name: 'Muster GmbH' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: 'Beta GmbH' }))
    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/finance/legacy-open-items?page=1&pageSize=50&customerId=c2'),
    )
  })

  it('ignores UUID-shaped customer ids while typing in the customer filter', () => {
    render(
      <LegacyOpenItemCustomerCombobox
        value='all'
        onChange={vi.fn()}
        customers={[
          { customer_id: 'beefcafe-dead-4bee-abcd-0123456789ab', customer_name: 'Franz Huber' },
          { customer_id: 'face0fed-bead-4cab-bede-fedcba987654', customer_name: 'Muster GmbH' },
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('combobox', { name: deFinance.legacyOpenItems.customerFilter }))
    fireEvent.change(screen.getByPlaceholderText(deFinance.legacyOpenItems.customerSearchPlaceholder), {
      target: { value: 'Hub' },
    })
    expect(screen.getByRole('option', { name: 'Franz Huber' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Muster GmbH' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText(deFinance.legacyOpenItems.customerSearchPlaceholder), {
      target: { value: 'dead' },
    })
    expect(screen.queryByRole('option', { name: 'Franz Huber' })).not.toBeInTheDocument()
    expect(screen.getByText(deFinance.legacyOpenItems.customerEmpty)).toBeInTheDocument()
  })

  it('shows the empty customer hint when no customer matches', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(listPage(1, 1))))
    renderPage()
    await screen.findAllByTestId('legacy-open-item-row')
    fireEvent.click(screen.getByRole('combobox', { name: deFinance.legacyOpenItems.customerFilter }))
    fireEvent.change(screen.getByPlaceholderText(deFinance.legacyOpenItems.customerSearchPlaceholder), {
      target: { value: 'zzz' },
    })
    expect(screen.getByText(deFinance.legacyOpenItems.customerEmpty)).toBeInTheDocument()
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
