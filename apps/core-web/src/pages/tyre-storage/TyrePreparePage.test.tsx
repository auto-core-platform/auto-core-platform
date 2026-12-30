import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { TyrePrepareItem, TyrePrepareList } from '@/api/tyre-prepare'
import { fetchWithAuth } from '@/api/client'
import { accessForRole } from '@/access/test-access'
import { getSelectionPaletteSection, publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { registerGermanUiForTests } from '@/test/german-ui'
import deInventory from '../../../../../locales/de/inventory.json'
import TyrePreparePage from './TyrePreparePage'
import TyrePreparePrintPage from './TyrePreparePrintPage'

registerGermanUiForTests()
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { activeSiteId: 'site-1', tyrePrepareListEnabled: true } }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('TECH') }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }))

// The API date is a fixture: the page must show it as is (no client calculation).
const API_DATE = '2026-12-07'

function item(overrides: Partial<TyrePrepareItem>): TyrePrepareItem {
  return {
    workshopOrderId: 'order-1',
    orderNumber: 'WA-1',
    scheduledStartAt: '2026-12-07T08:00:00.000Z',
    bayName: 'Bay 1',
    plate: 'W-1',
    customerName: 'Muster',
    tyreSetId: 'set-1',
    setLabel: 'Winter',
    setNumber: 'TS-000001',
    sizes: ['205/55 R16'],
    season: 'WINTER',
    locationCode: 'R2',
    binLabel: 'F1',
    worstStatus: 'GOOD',
    dotWarning: false,
    setSource: 'ORDER_LINK',
    needsSetChoice: false,
    setAssignable: true,
    prepared: false,
    preparedAt: null,
    occasion: 'Reifenwechsel',
    maybe: false,
    ...overrides,
  }
}

const ITEMS = [
  item({ workshopOrderId: 'o-late', tyreSetId: 's-late', orderNumber: 'WA-LATE', scheduledStartAt: '2026-12-07T14:00:00.000Z', locationCode: 'R1', binLabel: 'F2', worstStatus: 'URGENT' }),
  item({ workshopOrderId: 'o-early', tyreSetId: 's-early', orderNumber: 'WA-EARLY', scheduledStartAt: '2026-12-07T07:00:00.000Z', locationCode: 'R3', binLabel: 'F1', dotWarning: true }),
]

function listResponse(overrides: Partial<TyrePrepareList> = {}): Response {
  const body: TyrePrepareList = { targetDate: API_DATE, leadWorkingDays: 1, state: 'OK', items: ITEMS, ...overrides }
  return new Response(JSON.stringify(body))
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

function renderPage(path = '/workshop/tyre-storage/prepare', Page = TyrePreparePage) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Page />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function rowOrder() {
  return screen.getAllByRole('listitem').map((row) => row.getAttribute('data-testid'))
}

function calls(method: string) {
  return vi.mocked(fetchWithAuth).mock.calls.filter(([, init]) => (init?.method ?? 'GET') === method)
}

describe('TyrePreparePage', () => {
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset()
    vi.mocked(toast).mockReset()
    vi.mocked(toast.error).mockReset()
  })
  afterEach(() => publishSelectionPaletteSection(null))

  it('WHEN the list opens THEN the header shows the server date and rows are sorted by Regal · Fach', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => listResponse())
    renderPage()

    expect(await screen.findByText(/07\.12\.2026/)).toBeInTheDocument()
    // No client date calculation: the request carries no date.
    expect(vi.mocked(fetchWithAuth).mock.calls[0][0]).toBe('/api/tyre-sets/prepare')
    expect(rowOrder()).toEqual(['prepare-row-o-late:s-late', 'prepare-row-o-early:s-early'])
    expect(screen.queryByText(/tyreStorage\./)).not.toBeInTheDocument()
    expect(screen.getByText('Dringend')).toBeInTheDocument()
    expect(screen.getByText(deInventory.tyreStorage.prepare.dotWarning)).toBeInTheDocument()
    expect(screen.getByText('R1 · F2')).toHaveClass('text-2xl')
  })

  it('WHEN the API omits the customer name THEN the row shows plate, order and set without a stray separator (AUT-2493)', async () => {
    const noCustomer = { ...item({ orderNumber: 'WA-TECH', plate: 'W-TECH1' }), customerName: undefined }
    vi.mocked(fetchWithAuth).mockImplementation(async () => listResponse({ items: [noCustomer] }))
    renderPage()

    expect(await screen.findByText('W-TECH1')).toBeVisible()
    expect(screen.getByText('WA-TECH')).toBeVisible()
    expect(screen.getByText('Winter')).toBeVisible()
    expect(screen.queryByText(/Muster/)).not.toBeInTheDocument()
    expect(screen.getByText('W-TECH1').parentElement?.textContent).toBe('W-TECH1')
  })

  it('WHEN sorted by time THEN the earliest job comes first', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => listResponse())
    renderPage()
    await screen.findByText('R1 · F2')

    fireEvent.click(screen.getByRole('radio', { name: deInventory.tyreStorage.prepare.sortTime }))

    expect(rowOrder()).toEqual(['prepare-row-o-early:s-early', 'prepare-row-o-late:s-late'])
  })

  it('WHEN a row is ticked THEN it is prepared at once, no dialog opens and the toast offers undo that reverts it', async () => {
    let releaseTick: (response: Response) => void = () => undefined
    vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) => {
      if (init?.method === 'PUT') return new Promise<Response>((resolve) => (releaseTick = resolve))
      if (init?.method === 'DELETE') return json({ tyreSetId: 's-late', workshopOrderId: 'o-late', prepared: false, preparedAt: null })
      return listResponse()
    })
    renderPage()
    const row = within(await screen.findByTestId('prepare-row-o-late:s-late'))

    fireEvent.click(row.getByRole('button', { name: deInventory.tyreStorage.prepare.markPrepared }))

    // Optimistic: the server has not answered yet.
    await waitFor(() => expect(row.getByRole('button', { name: deInventory.tyreStorage.prepare.undoPrepared })).toBeInTheDocument())
    expect(row.getByText(deInventory.tyreStorage.prepare.prepared)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    const [, options] = vi.mocked(toast).mock.calls[0]
    expect(options?.action).toMatchObject({ label: deInventory.tyreStorage.prepare.undo })

    await act(async () => {
      releaseTick(json({ tyreSetId: 's-late', workshopOrderId: 'o-late', prepared: true, preparedAt: '2026-12-06T10:00:00.000Z' }))
    })
    await act(async () => {
      ;(options?.action as unknown as { onClick: () => void }).onClick()
    })

    await waitFor(() => expect(row.getByRole('button', { name: deInventory.tyreStorage.prepare.markPrepared })).toBeInTheDocument())
    const [url] = calls('DELETE')[0]
    expect(String(url)).toContain('expectedPreparedAt=2026-12-06T10%3A00%3A00.000Z')
  })

  it('WHEN the tick fails THEN the row rolls back and an error toast shows', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) =>
      init?.method === 'PUT' ? json({ statusCode: 500, message: 'x' }, 500) : listResponse(),
    )
    renderPage()
    const row = within(await screen.findByTestId('prepare-row-o-late:s-late'))

    fireEvent.click(row.getByRole('button', { name: deInventory.tyreStorage.prepare.markPrepared }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deInventory.tyreStorage.prepare.failed))
    expect(row.getByRole('button', { name: deInventory.tyreStorage.prepare.markPrepared })).toBeInTheDocument()
  })

  it('WHEN the API returns 409 on untick THEN the list refetches and a toast shows', async () => {
    const prepared = [item({ workshopOrderId: 'o-1', tyreSetId: 's-1', prepared: true, preparedAt: '2026-12-06T10:00:00.000Z' })]
    vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) =>
      init?.method === 'DELETE' ? json({ statusCode: 409, code: 'TYRE_PREPARATION_CHANGED' }, 409) : listResponse({ items: prepared }),
    )
    renderPage()
    const row = within(await screen.findByTestId('prepare-row-o-1:s-1'))
    expect(calls('GET')).toHaveLength(1)

    fireEvent.click(row.getByRole('button', { name: deInventory.tyreStorage.prepare.undoPrepared }))

    await waitFor(() => expect(calls('GET')).toHaveLength(2))
    expect(toast.error).toHaveBeenCalledWith(deInventory.tyreStorage.prepare.conflict)
  })

  it('WHEN a row is selected THEN Cmd+K offers mark and the same toggle runs', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) =>
      init?.method === 'PUT' ? json({ tyreSetId: 's-late', workshopOrderId: 'o-late', prepared: true, preparedAt: '2026-12-06T10:00:00.000Z' }) : listResponse(),
    )
    renderPage()
    const row = await screen.findByTestId('prepare-row-o-late:s-late')

    act(() => within(row).getByRole('button', { name: deInventory.tyreStorage.prepare.markPrepared }).focus())

    await waitFor(() => expect(getSelectionPaletteSection()?.items.map((entry) => entry.label)).toEqual([deInventory.tyreStorage.prepare.cmdMark]))
    await act(async () => {
      getSelectionPaletteSection()?.items[0].onSelect()
    })
    await waitFor(() => expect(within(row).getByRole('button', { name: deInventory.tyreStorage.prepare.undoPrepared })).toBeInTheDocument())
    await waitFor(() => expect(getSelectionPaletteSection()?.items.map((entry) => entry.label)).toEqual([deInventory.tyreStorage.prepare.cmdUnmark]))
  })

  it('WHEN a visit has no tyre reason THEN its set sits collapsed under "Vielleicht" and every row names the occasion (AUT-4163)', async () => {
    const oil = item({ workshopOrderId: 'o-oil', tyreSetId: 's-oil', orderNumber: 'WA-OIL', occasion: 'Ölservice', maybe: true })
    vi.mocked(fetchWithAuth).mockImplementation(async () => listResponse({ items: [item({}), oil] }))
    renderPage()

    const section = await screen.findByTestId('prepare-maybe')
    expect(section).not.toHaveAttribute('open')
    expect(within(section).getByText('Vielleicht: Räder im Lager (1)')).toBeInTheDocument()
    expect(within(section).getByText('Ölservice')).toBeInTheDocument()
    expect(screen.getAllByTestId(/^prepare-row-/).filter((row) => !section.contains(row))).toHaveLength(1)
    expect(screen.getByText('Reifenwechsel')).toBeInTheDocument()
    expect(screen.getByText('1 von 1 offen')).toBeInTheDocument()
  })

  it('WHEN only maybe rows exist THEN the list says there are no tyre jobs and keeps them reachable (AUT-4163)', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => listResponse({ items: [item({ occasion: null, maybe: true })] }))
    renderPage()

    expect(await screen.findByText(deInventory.tyreStorage.prepare.empty)).toBeInTheDocument()
    expect(within(screen.getByTestId('prepare-maybe')).getByText(deInventory.tyreStorage.prepare.noOccasion)).toBeInTheDocument()
  })

  it.each([
    ['the list', TyrePreparePage],
    ['the printout', TyrePreparePrintPage],
  ])('WHEN %s shows a row THEN it names TS number and size, both sizes for mixed fitment (AUT-4202)', async (_name, Page) => {
    const rows = [
      item({ setNumber: 'TS-000036' }),
      item({ workshopOrderId: 'o-2', tyreSetId: 's-2', setNumber: 'TS-000037', sizes: ['225/45 R17', '255/40 R17'] }),
      item({ workshopOrderId: 'o-3', tyreSetId: 's-3', setNumber: 'TS-000038', sizes: [] }),
    ]
    vi.mocked(fetchWithAuth).mockImplementation(async () => listResponse({ items: rows }))
    renderPage('/workshop/tyre-storage/prepare', Page)

    await screen.findByText('TS-000036')
    expect(screen.getAllByTestId('prepare-set-identity').map((node) => node.textContent)).toEqual([
      'TS-000036 · 205/55 R16',
      'TS-000037 · 225/45 R17 / 255/40 R17',
      'TS-000038',
    ])
  })

  it('shows the empty state', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => listResponse({ items: [] }))
    renderPage()
    expect(await screen.findByText(deInventory.tyreStorage.prepare.empty)).toBeInTheDocument()
  })

  it('shows the too-many state with the server date', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => listResponse({ items: [], state: 'TYRE_PREPARE_TOO_MANY' }))
    renderPage()
    expect(await screen.findByText(deInventory.tyreStorage.prepare.tooMany)).toBeInTheDocument()
    expect(screen.queryByText(deInventory.tyreStorage.prepare.empty)).not.toBeInTheDocument()
  })

  it('shows the no-working-day message on 422', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => json({ statusCode: 422, code: 'TYRE_PREPARE_NO_WORKING_DAY' }, 422))
    renderPage()
    expect(await screen.findByText(deInventory.tyreStorage.prepare.noWorkingDay)).toBeInTheDocument()
  })

  it('requests the picked date', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => listResponse())
    renderPage('/workshop/tyre-storage/prepare?date=2026-12-07')
    await screen.findByText(/07\.12\.2026/)
    expect(vi.mocked(fetchWithAuth).mock.calls[0][0]).toBe('/api/tyre-sets/prepare?date=2026-12-07')

    fireEvent.change(screen.getByLabelText(deInventory.tyreStorage.prepare.datePicker), { target: { value: '2026-12-08' } })

    await waitFor(() => expect(vi.mocked(fetchWithAuth).mock.calls.at(-1)?.[0]).toBe('/api/tyre-sets/prepare?date=2026-12-08'))
  })
})
