import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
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
  next_due_date: '2026-10-14',
  instalments: [] as { due_date: string; remaining_amount: string; overdue: boolean }[],
  overdue_instalment_count: 0,
  overdue_amount: '0.00',
}

const INSTALMENT_ITEM = {
  ...ITEM,
  id: 'oi-2',
  doc_no: 'RE-A-2001',
  due_date: '2026-12-15',
  next_due_date: '2026-12-15',
  original_amount: '900.00',
  remaining_amount: '600.00',
  instalments: [
    { due_date: '2026-11-15', remaining_amount: '300.00', overdue: true },
    { due_date: '2026-12-15', remaining_amount: '300.00', overdue: false },
  ],
  overdue_instalment_count: 1,
  overdue_amount: '300.00',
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

  it('shows the overdue part and lets the instalments be expanded', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      new Response(JSON.stringify({ ...listPage(1, 1), items: [INSTALMENT_ITEM] })),
    )
    renderPage()
    const row = await screen.findByTestId('legacy-open-item-row')
    expect(row).toHaveTextContent(/1\/2 Raten überfällig: .*300,00/)
    const list = within(row).getByTestId('legacy-open-item-instalments')
    expect(list).not.toBeVisible()
    fireEvent.click(within(row).getByRole('button', { name: 'Raten (2)' }))
    expect(list).toBeVisible()
    expect(list).toHaveTextContent('Rate 1')
    expect(list).toHaveTextContent('Rate 2')
  })

  it('shows no instalment controls for an item without instalments', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(listPage(1, 1))))
    renderPage()
    await screen.findByTestId('legacy-open-item-row')
    expect(screen.queryByTestId('legacy-open-item-instalments')).not.toBeInTheDocument()
    expect(screen.queryByTestId('legacy-open-item-overdue-part')).not.toBeInTheDocument()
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
