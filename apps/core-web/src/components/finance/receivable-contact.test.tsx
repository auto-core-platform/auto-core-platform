import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { fetchCursorListPage } from '@/api/cursor-list-fetch'
import { mockListLayout } from '@/components/data-table/data-table-infinite-test-utils'
import { followUpInDays } from '@/components/vehicles/pickerl-follow-up'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { parseReceivablesFilter, receivablesFilterQuery } from '@/lib/receivables-filter'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { ReceivablesFilterBar } from './receivables-filter-bar'
import { ReceivableCustomersTable } from './receivables-tables'

const session = vi.hoisted(() => ({ role: 'ACCOUNTING' as FixtureRole }))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/cursor-list-fetch', () => ({ fetchCursorListPage: vi.fn(), fetchCursorListCount: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(session.role), useRetryAccess: vi.fn() }))
vi.mock('@/auth/use-scope-context-digest', () => ({
  useScopeContextDigest: () => 'tenant-a',
  useScopeContextReady: () => true,
  useScopeContextQuarantined: () => false,
  useScopeHandshakeBlocking: () => false,
  useScopeExplicitRefreshRequired: () => false,
}))
vi.mock('@/features/saved-views/SavedViewsProvider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/saved-views/SavedViewsProvider')>()),
  useSavedViews: () => ({ savedViews: [], isLoading: false, isOfflineError: false, renamingView: null }),
}))

const t = deFinance.receivables.contact
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111'

const customer = (over: Record<string, unknown> = {}) => ({
  customerId: CUSTOMER_ID,
  customerName: 'Muster GmbH',
  customerType: 'COMPANY',
  openTotal: '700.00',
  overdueTotal: '700.00',
  oldestDueDate: '2026-11-20',
  invoiceCount: 1,
  nonEurInvoiceCount: 0,
  buckets: { notDue: '0.00', days1To30: '700.00', days31To60: '0.00', days61To90: '0.00', days91Plus: '0.00' },
  phone: '+43 660 123 45 67',
  email: 'buchhaltung@muster.at',
  lastContact: null,
  ...over,
})

/** What Cmd+K offers while the table is mounted. */
function Palette() {
  return (
    <ul aria-label='palette'>
      {useMountedPageActions().flatMap((action) =>
        (action.children ?? []).map((child) => (
          <li key={child.id}>
            <button type='button' onClick={child.onSelect}>{`${action.label}: ${child.label}`}</button>
          </li>
        )),
      )}
    </ul>
  )
}

function renderTable(rows: unknown[] = [customer()]) {
  vi.mocked(fetchCursorListPage).mockResolvedValue({ data: rows, meta: { nextCursor: null, hasNextPage: false, limit: 50 } } as never)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <ReceivableCustomersTable filter={{}} onOpenCustomerInvoices={vi.fn()} />
        <Palette />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function openDialog() {
  fireEvent.click(await screen.findByRole('button', { name: t.record }))
  return screen.getByRole('dialog')
}

async function chooseOutcome(dialog: HTMLElement, label: string) {
  fireEvent.keyDown(within(dialog).getByRole('combobox'), { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name: label }))
}

let restoreLayout: () => void

beforeEach(() => {
  restoreLayout = mockListLayout()
  session.role = 'ACCOUNTING'
  vi.mocked(fetchWithAuth).mockReset()
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  restoreLayout()
})

describe('Collection calls in the customer list (AUT-4207)', () => {
  it('links phone and e-mail and says when there was no contact yet', async () => {
    renderTable()
    expect(await screen.findByRole('link', { name: '+43 660 123 45 67' })).toHaveAttribute('href', 'tel:+436601234567')
    expect(screen.getByRole('link', { name: 'buchhaltung@muster.at' })).toHaveAttribute('href', 'mailto:buchhaltung@muster.at')
    expect(screen.getByText(t.none)).toBeInTheDocument()
  })

  it('shows the latest contact with note, actor and due resubmission day', async () => {
    renderTable([
      customer({
        lastContact: {
          outcome: 'PAYMENT_PROMISED',
          note: 'zahlt nächste Woche',
          followUpOn: followUpInDays(0),
          createdAt: new Date().toISOString(),
          actorName: 'Anna Huber',
        },
      }),
    ])
    const cell = await screen.findByTestId('receivable-last-contact')
    expect(cell).toHaveTextContent(t.outcomes.PAYMENT_PROMISED)
    expect(cell).toHaveTextContent('Anna Huber')
    expect(cell).toHaveTextContent('zahlt nächste Woche')
    expect(within(cell).getByText(new RegExp(t.followUpOn))).toHaveClass('text-destructive')
  })

  it('marks a missing result and does not send', async () => {
    renderTable()
    const dialog = await openDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    expect(await within(dialog).findByText(t.outcomeRequired)).toBeInTheDocument()
    expect(within(dialog).getByRole('combobox')).toHaveAccessibleDescription(t.outcomeRequired)
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('saves result, note and day, closes and reads the list again', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}', { status: 201 }))
    renderTable()
    const dialog = await openDialog()
    await chooseOutcome(dialog, t.outcomes.INVOICE_NOT_RECEIVED)
    fireEvent.change(within(dialog).getByLabelText(t.note), { target: { value: '  neu schicken ' } })
    fireEvent.click(within(dialog).getByTestId('collection-follow-up-week'))
    const reads = vi.mocked(fetchCursorListPage).mock.calls.length
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const [url, init] = vi.mocked(fetchWithAuth).mock.calls[0]!
    expect(url).toBe(`/api/finance/receivables/customers/${CUSTOMER_ID}/contacts`)
    expect(JSON.parse(String(init?.body))).toEqual({
      outcome: 'INVOICE_NOT_RECEIVED',
      note: 'neu schicken',
      followUpOn: followUpInDays(7),
    })
    await waitFor(() => expect(vi.mocked(fetchCursorListPage).mock.calls.length).toBeGreaterThan(reads))
  })

  it('keeps the dialog open when saving fails', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}', { status: 500 }))
    renderTable()
    const dialog = await openDialog()
    await chooseOutcome(dialog, t.outcomes.REACHED)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Speichern' })).toBeEnabled())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('offers "Kontakt erfassen" per customer in Cmd+K', async () => {
    renderTable()
    fireEvent.click(await screen.findByRole('button', { name: `${t.record}: Muster GmbH` }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Muster GmbH')
  })

  it('offers no contact button without the permission', async () => {
    session.role = 'SALES'
    renderTable()
    await screen.findByText(t.none)
    expect(screen.queryByRole('button', { name: t.record })).not.toBeInTheDocument()
  })

  it('has every contact text in German and English', () => {
    expect(Object.keys(enFinance.receivables.contact)).toEqual(Object.keys(deFinance.receivables.contact))
    expect(Object.keys(enFinance.receivables.contact.outcomes)).toEqual(Object.keys(deFinance.receivables.contact.outcomes))
  })
})

describe('"Wiedervorlage fällig" filter (AUT-4207)', () => {
  it('toggles the filter', () => {
    const onChange = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReceivablesFilterBar filter={{}} onChange={onChange} onSearchChange={vi.fn()} />
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: deFinance.receivables.filters.followUpDue }))
    expect(onChange).toHaveBeenCalledWith({ followUpDue: true })
  })

  it('round-trips through the URL and the API query', () => {
    const filter = parseReceivablesFilter(new URLSearchParams('followUpDue=true'))
    expect(filter.followUpDue).toBe(true)
    expect(receivablesFilterQuery(filter).get('followUpDue')).toBe('true')
  })
})
