import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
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

const C1 = '11111111-1111-4111-8111-111111111111'
const C2 = '22222222-2222-4222-8222-222222222222'

const ITEM = {
  id: 'oi-1',
  customer_id: C1,
  customer_name: 'Muster GmbH',
  doc_type: 'INVOICE',
  doc_no: 'OLD-001',
  doc_date: '2026-09-30',
  due_date: '2026-10-14',
  currency: 'EUR',
  original_amount: '120.00',
  remaining_amount: '70.00',
  overdue: true,
  days_overdue: 52,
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

const LE1 = '33333333-3333-4333-8333-333333333333'
const LE2 = '44444444-4444-4444-8444-444444444444'

function entityPage(items = [{ ...ITEM, legal_entity_id: LE1, legal_entity_name: 'Firma Eins' }]) {
  return {
    ...listPage(1, items.length),
    items,
    legal_entities: [
      { legal_entity_id: LE1, name: 'Firma Eins', as_of: '2026-12-18', count: items.length, remaining_amount: '70.00', overdue_amount: '70.00' },
      { legal_entity_id: LE2, name: 'Firma Zwei', as_of: '2026-11-29', count: 0, remaining_amount: '15.00', overdue_amount: '0.00' },
    ],
  }
}

const AGING = {
  buckets: [
    { bucket: 'DAYS_1_30', count: 0, overdue_amount: '0.00' },
    { bucket: 'DAYS_31_60', count: 1, overdue_amount: '70.00' },
    { bucket: 'DAYS_61_90', count: 0, overdue_amount: '0.00' },
    { bucket: 'DAYS_91_PLUS', count: 0, overdue_amount: '0.00' },
  ],
}

/** Two pages of a 3-item snapshot; the customer options always list every customer. */
function listPage(page: number, total = 3) {
  return {
    as_of: '2026-11-01',
    items: [ITEM],
    page,
    page_size: 2,
    total,
    totals: { remaining_amount: '88.00', overdue_amount: '70.00', by_customer: [] },
    aging: AGING,
    customers: [
      { customer_id: C1, customer_name: 'Muster GmbH' },
      { customer_id: C2, customer_name: 'Beta GmbH' },
    ],
  }
}

function LocationProbe() {
  const location = useLocation()
  return <output data-testid='location'>{location.search}</output>
}

function OpenFromSearch() {
  const navigate = useNavigate()
  return <button onClick={() => navigate('/finance/legacy-open-items?search=OLD-001')}>open-hit</button>
}

function GoToPage3() {
  const navigate = useNavigate()
  return <button onClick={() => navigate('/finance/legacy-open-items?page=3')}>go-page-3</button>
}

function renderPage(entry = '/finance/legacy-open-items') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <LegacyOpenItemsPage />
        <LocationProbe />
        <GoToPage3 />
        <OpenFromSearch />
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

  const noSnapshot = () => ({ ...listPage(1, 0), as_of: null, items: [], customers: [] })

  it.each(['OWNER', 'ADMIN'] as const)('without a snapshot leads %s to the import wizard (AUT-2967)', async (role) => {
    session.role = role
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(noSnapshot())))
    renderPage()
    expect(await screen.findByRole('link', { name: deFinance.legacyOpenItems.importAction })).toHaveAttribute(
      'href',
      '/settings/data-import?entity=LEGACY_OPEN_ITEM',
    )
    expect(screen.getByText(deFinance.legacyOpenItems.noImport)).toBeInTheDocument()
  })

  it('without a snapshot tells accounting to ask an admin (AUT-2967)', async () => {
    session.role = 'ACCOUNTING'
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(noSnapshot())))
    renderPage()
    expect(await screen.findByText(deFinance.legacyOpenItems.askAdmin)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: deFinance.legacyOpenItems.importAction })).not.toBeInTheDocument()
  })

  it('keeps the plain empty message when a snapshot exists but the filter matches nothing (AUT-2967)', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ ...listPage(1, 0), items: [] })))
    renderPage()
    expect(await screen.findByText(deFinance.legacyOpenItems.empty)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: deFinance.legacyOpenItems.importAction })).not.toBeInTheDocument()
  })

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

  const lastUrl = () => String(vi.mocked(fetchWithAuth).mock.lastCall?.[0])
  const location = () => screen.getByTestId('location')
  const respond = (total = 3) =>
    vi.mocked(fetchWithAuth).mockImplementation((url) =>
      Promise.resolve(
        new Response(JSON.stringify(listPage(Number(new URL(String(url), 'http://x').searchParams.get('page')), total))),
      ),
    )

  it('sorts from the column head, keeps the sort in the URL, flips it and returns to page 1', async () => {
    respond()
    renderPage('/finance/legacy-open-items?page=2')
    await screen.findByTestId('legacy-open-item-row')
    const head = () => screen.getByRole('columnheader', { name: deFinance.legacyOpenItems.columns.remaining })
    expect(head()).toHaveAttribute('aria-sort', 'none')

    fireEvent.click(within(head()).getByRole('button'))
    await waitFor(() => expect(lastUrl()).toBe('/api/finance/legacy-open-items?page=1&pageSize=50&sort=remaining&direction=desc'))
    expect(location()).toHaveTextContent('?sort=remaining&dir=desc')
    await waitFor(() => expect(head()).toHaveAttribute('aria-sort', 'descending'))

    fireEvent.click(within(head()).getByRole('button'))
    await waitFor(() => expect(lastUrl()).toContain('sort=remaining&direction=asc'))
    await waitFor(() => expect(head()).toHaveAttribute('aria-sort', 'ascending'))
  })

  it('reads the sort from the URL and drops a value the API would refuse', async () => {
    respond()
    renderPage('/finance/legacy-open-items?sort=dueDate&bucket=DAYS_31_60')
    await screen.findByTestId('legacy-open-item-row')
    expect(lastUrl()).toBe('/api/finance/legacy-open-items?page=1&pageSize=50&bucket=DAYS_31_60&sort=dueDate&direction=asc')
    cleanup()
    renderPage('/finance/legacy-open-items?sort=doc_no&bucket=NOT_DUE')
    await screen.findByTestId('legacy-open-item-row')
    expect(lastUrl()).toBe('/api/finance/legacy-open-items?page=1&pageSize=50')
  })

  it('shows the days overdue in the table and on the card', async () => {
    respond(1)
    renderPage()
    expect(await screen.findByTestId('legacy-open-item-row')).toHaveTextContent('Überfällig seit 52 Tagen')
    expect(screen.getByTestId('legacy-open-item-card')).toHaveTextContent('Überfällig seit 52 Tagen')
  })

  it('shows the age groups with their sums and toggles the filter', async () => {
    respond()
    renderPage()
    expect(await screen.findByTestId('legacy-open-items-overdue-total')).toHaveTextContent(/70,00/)
    const group = () => screen.getByTestId('legacy-open-items-age-DAYS_31_60')
    expect(group()).toHaveTextContent('31–60 Tage')
    expect(group()).toHaveTextContent(/70,00/)

    fireEvent.click(group())
    await waitFor(() => expect(lastUrl()).toContain('bucket=DAYS_31_60'))
    await waitFor(() => expect(group()).toHaveAttribute('aria-pressed', 'true'))
    fireEvent.click(group())
    await waitFor(() => expect(location()).toHaveTextContent(''))
    await waitFor(() => expect(group()).toHaveAttribute('aria-pressed', 'false'))
  })

  it('jumps to the last and back to the first page', async () => {
    respond(81)
    renderPage()
    const status = () => screen.getByTestId('legacy-open-items-page')
    await screen.findByTestId('legacy-open-items-page')
    fireEvent.click(screen.getByRole('button', { name: deFinance.legacyOpenItems.lastPage }))
    await waitFor(() => expect(status()).toHaveTextContent('Seite 41 von 41'))
    expect(screen.getByRole('button', { name: deFinance.legacyOpenItems.lastPage })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: deFinance.legacyOpenItems.firstPage }))
    await waitFor(() => expect(status()).toHaveTextContent('Seite 1 von 41'))
  })

  it('hides settled items by default and sends includeSettled with the switch', async () => {
    vi.mocked(fetchWithAuth).mockImplementation((url) =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            ...listPage(1, 1),
            items: String(url).includes('includeSettled=true')
              ? [{ ...INSTALMENT_ITEM, id: 'oi-settled', remaining_amount: '0.00', instalments: [], overdue: false }]
              : [],
          }),
        ),
      ),
    )
    renderPage()
    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/finance/legacy-open-items?page=1&pageSize=50'),
    )
    const toggle = screen.getByRole('button', { name: deFinance.legacyOpenItems.showSettled })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenLastCalledWith(
        '/api/finance/legacy-open-items?page=1&pageSize=50&includeSettled=true',
      ),
    )
    expect((await screen.findAllByText(deFinance.legacyOpenItems.settled)).length).toBeGreaterThan(0)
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

  it('shows balance date, sum and assignment per legal entity from two legal entities on', async () => {
    const items = [
      { ...ITEM, legal_entity_id: LE1, legal_entity_name: 'Firma Eins' },
      { ...ITEM, id: 'oi-le2', doc_no: 'OLD-002', legal_entity_id: LE2, legal_entity_name: 'Firma Zwei' },
    ]
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(entityPage(items))))
    renderPage()
    const totals = await screen.findAllByTestId('legacy-open-items-entity-total')
    expect(totals[0]).toHaveTextContent(/Firma Eins: .*70,00.*überfällig: .*70,00.*Stand 18\. Dez\. 2026/)
    expect(totals[1]).toHaveTextContent(/Firma Zwei: .*15,00.*überfällig: .*0,00.*Stand 29\. Nov\. 2026/)
    expect(screen.getByText(deFinance.legacyOpenItems.asOfNoteEntities)).toBeInTheDocument()
    expect(screen.queryByTestId('legacy-open-items-total')).not.toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: deFinance.legacyOpenItems.columns.legalEntity })).toBeInTheDocument()
    const [first, second] = screen.getAllByTestId('legacy-open-item-row')
    expect(within(first).getByRole('cell', { name: 'Firma Eins' })).toBeInTheDocument()
    expect(within(second).getByRole('cell', { name: 'Firma Zwei' })).toBeInTheDocument()
    const [firstCard, secondCard] = screen.getAllByTestId('legacy-open-item-card')
    expect(firstCard).toHaveTextContent('Rechtsträger: Firma Eins')
    expect(secondCard).toHaveTextContent('Rechtsträger: Firma Zwei')
    expect(screen.getByRole('combobox', { name: deFinance.legacyOpenItems.legalEntityFilter })).toBeInTheDocument()
  })

  it('keeps the dates per legal entity when a filter leaves no items', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(entityPage([]))))
    renderPage(`/finance/legacy-open-items?legalEntityId=${LE2}`)
    expect(await screen.findByText(deFinance.legacyOpenItems.empty)).toBeInTheDocument()
    expect(screen.getByTestId('legacy-open-items-entity-total')).toHaveTextContent('Firma Zwei')
    expect(fetchWithAuth).toHaveBeenCalledWith(`/api/finance/legacy-open-items?page=1&pageSize=50&legalEntityId=${LE2}`)
  })

  it('drops an unknown legal entity id from the URL', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(() => Promise.resolve(new Response(JSON.stringify(entityPage()))))
    renderPage(`/finance/legacy-open-items?legalEntityId=${C2}`)
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^$/))
  })

  it('stays as before with one legal entity: one date, one total, no column and no filter', async () => {
    const page = entityPage()
    vi.mocked(fetchWithAuth).mockResolvedValue(
      new Response(JSON.stringify({ ...page, legal_entities: page.legal_entities.slice(0, 1) })),
    )
    renderPage()
    expect(await screen.findByTestId('legacy-open-items-total')).toBeInTheDocument()
    expect(screen.getByTestId('legacy-open-items-stand')).toHaveTextContent(/Stand /)
    expect(screen.queryByTestId('legacy-open-items-entity-totals')).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: deFinance.legacyOpenItems.columns.legalEntity })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: deFinance.legacyOpenItems.legalEntityFilter })).not.toBeInTheDocument()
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
      expect(fetchWithAuth).toHaveBeenLastCalledWith(`/api/finance/legacy-open-items?page=1&pageSize=50&customerId=${C2}`),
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

  it('reads customer, overdue and page from the URL and writes changes back', async () => {
    vi.mocked(fetchWithAuth).mockImplementation((url) =>
      Promise.resolve(new Response(JSON.stringify(listPage(String(url).includes('page=2') ? 2 : 1)))),
    )
    renderPage(`/finance/legacy-open-items?customerId=${C1}&overdue=true&page=2`)
    await screen.findAllByTestId('legacy-open-item-row')
    expect(fetchWithAuth).toHaveBeenCalledWith(
      `/api/finance/legacy-open-items?page=2&pageSize=50&overdue=true&customerId=${C1}`,
    )
    fireEvent.click(screen.getByRole('button', { name: deFinance.legacyOpenItems.overdueOnly }))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(new RegExp(`^\\?customerId=${C1}$`)))
  })

  it('keeps the URL page while the response for it is pending and old data has fewer pages', async () => {
    const pending = new Promise<Response>(() => undefined)
    vi.mocked(fetchWithAuth).mockImplementation((url) =>
      String(url).includes('page=3') ? pending : Promise.resolve(new Response(JSON.stringify(listPage(2)))),
    )
    renderPage('/finance/legacy-open-items?page=2')
    await screen.findAllByTestId('legacy-open-item-row')
    fireEvent.click(screen.getByRole('button', { name: 'go-page-3' }))
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledWith('/api/finance/legacy-open-items?page=3&pageSize=50'))
    expect(screen.getByTestId('location')).toHaveTextContent('?page=3')
  })

  it.each([
    ['a malformed id', 'foreign-id'],
    ['an unknown uuid', '33333333-3333-4333-8333-333333333333'],
  ])('falls back to all customers for %s and cleans the URL', async (_name, id) => {
    vi.mocked(fetchWithAuth).mockImplementation(() => Promise.resolve(new Response(JSON.stringify(listPage(1, 1)))))
    renderPage(`/finance/legacy-open-items?customerId=${id}&page=3`)
    await screen.findAllByTestId('legacy-open-item-row')
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^$/))
    expect(screen.queryByText(deFinance.legacyOpenItems.loadFailed)).not.toBeInTheDocument()
  })

  it('never sends a malformed customer id to the API', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(() => Promise.resolve(new Response(JSON.stringify(listPage(1, 1)))))
    renderPage('/finance/legacy-open-items?customerId=foreign-id')
    await screen.findAllByTestId('legacy-open-item-row')
    for (const [url] of vi.mocked(fetchWithAuth).mock.calls) expect(String(url)).not.toContain('customerId')
  })

  it('steps back to the last page when the URL page is beyond the end', async () => {
    vi.mocked(fetchWithAuth).mockImplementation((url) =>
      Promise.resolve(
        new Response(
          JSON.stringify(String(url).includes('page=9') ? { ...listPage(9), items: [] } : listPage(2)),
        ),
      ),
    )
    renderPage('/finance/legacy-open-items?page=9')
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?page=2'))
    expect(await screen.findByTestId('legacy-open-items-page')).toHaveTextContent('Seite 2 von 2')
  })

  it('prefills the search box and filters on the search of the URL', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(listPage(1, 1))))
    renderPage('/finance/legacy-open-items?search=OLD-001')
    await screen.findAllByTestId('legacy-open-item-row')
    expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/finance/legacy-open-items?page=1&pageSize=50&search=OLD-001')
    expect(screen.getByRole('searchbox')).toHaveValue('OLD-001')
  })

  it('resets page and filters when a search hit opens the list that is already open', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(() => Promise.resolve(new Response(JSON.stringify(listPage(2)))))
    renderPage(`/finance/legacy-open-items?customerId=${C1}&overdue=true&page=2`)
    await screen.findAllByTestId('legacy-open-item-row')
    fireEvent.click(screen.getByRole('button', { name: 'open-hit' }))
    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/finance/legacy-open-items?page=1&pageSize=50&search=OLD-001'),
    )
    expect(screen.getByTestId('location')).toHaveTextContent(/^\?search=OLD-001$/)
  })

  it('hides the pager when everything fits on one page', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(listPage(1, 1))))
    renderPage()
    await screen.findAllByTestId('legacy-open-item-row')
    expect(screen.queryByTestId('legacy-open-items-page')).not.toBeInTheDocument()
  })

  describe('age of the snapshot', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-12-19T12:00:00Z'))
    })
    afterEach(() => vi.useRealTimers())

    it.each([
      { asOf: '2026-07-22', age: 'Stand 22. Juli 2026, vor 150 Tagen', stale: 'true' },
      { asOf: '2026-11-19', age: 'vor 30 Tagen', stale: 'true' },
      { asOf: '2026-11-20', age: 'vor 29 Tagen', stale: 'false' },
      { asOf: '2026-12-18', age: 'vor 1 Tag', stale: 'false' },
      { asOf: '2026-12-19', age: 'heute', stale: 'false' },
    ])('shows "$age" for $asOf (warning: $stale) with the payments note', async ({ asOf, age, stale }) => {
      vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ ...listPage(1, 1), as_of: asOf })))
      renderPage()
      const stand = await screen.findByTestId('legacy-open-items-stand')
      expect(stand).toHaveTextContent(age)
      expect(stand).toHaveTextContent(deFinance.legacyOpenItems.asOfNote)
      expect(stand).toHaveAttribute('data-stale', stale)
    })

    it('shows "view only" and no age without a snapshot', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(
        new Response(JSON.stringify({ ...listPage(1, 0), as_of: null, items: [] })),
      )
      renderPage()
      expect(await screen.findByText(deFinance.legacyOpenItems.noImport)).toBeInTheDocument()
      expect(screen.getByText(deFinance.legacyOpenItems.readOnly)).toBeInTheDocument()
      expect(screen.queryByTestId('legacy-open-items-stand')).not.toBeInTheDocument()
    })
  })

  it('refuses a role without access', () => {
    session.role = 'SALES'
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(listPage(1))))
    renderPage()
    expect(screen.getByText(deFinance.legacyOpenItems.forbidden)).toBeInTheDocument()
  })

  it('shows the name of a row without customer_id as plain text', async () => {
    const orphan = { ...ITEM, id: 'oi-2', customer_id: null, customer_name: 'Ohne Kunde' }
    vi.mocked(fetchWithAuth).mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ ...listPage(1), items: [orphan] }))),
    )
    renderPage()
    expect(await screen.findAllByText('Ohne Kunde')).toHaveLength(2)
    expect(screen.queryByRole('link', { name: 'Ohne Kunde' })).toBeNull()
  })
})
