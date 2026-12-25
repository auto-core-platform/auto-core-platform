import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as client from '@/api/client'
import { downloadCsv } from '@/lib/csv'
import { i18n } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import enFinance from '../../../../../locales/en/finance.json'
import { AccountingExportNotExported } from './accounting-export-not-exported'

registerGermanUiForTests()

const accessState: { role: FixtureRole } = { role: 'ACCOUNTING' }
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(accessState.role) }))
vi.mock('@/api/client')
vi.mock('@/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/csv')>()),
  downloadCsv: vi.fn(),
}))

const fetchMock = client.fetchWithAuth as unknown as ReturnType<typeof vi.fn>

const row = {
  month: '2026-03',
  kind: 'STOCK_CORRECTION_NO_COST',
  count: 1,
  total: null,
  withoutCostCount: 1,
  mark: null,
}
const item = {
  id: 'tx-1',
  date: '2026-03-15',
  reference: 'BRK-1 Brake Disc',
  party: null,
  quantity: '-2',
  amount: null,
  discount: null,
  href: '/inventory/i1/ledger?movement=tx-1',
}

let rows: unknown[]

function respond(body: unknown, status = 200) {
  return Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status }))
}

beforeEach(() => {
  accessState.role = 'ACCOUNTING'
  rows = [row]
  fetchMock.mockReset()
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      rows = [{ ...row, mark: { markedByName: 'Ada Berg', markedAt: '2026-04-01T22:30:00.000Z' } }]
      return respond(null, 204)
    }
    return respond(url.includes('/items') ? [item] : rows)
  })
})
afterEach(cleanup)

function renderSection() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AccountingExportNotExported legalEntityId="le-1" dateFrom="2026-03-01" dateTo="2026-03-31" />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('AccountingExportNotExported', () => {
  it('lists a correction without cost with part, quantity and "ohne Kosten"', async () => {
    renderSection()
    const card = await screen.findByTestId('not-exported-2026-03.STOCK_CORRECTION_NO_COST')
    expect(card).toHaveTextContent('Bestandskorrektur ohne Kosten · März 2026')
    expect(card).toHaveTextContent('1 Eintrag · ohne Kosten')

    fireEvent.click(within(card).getByRole('button', { name: 'Einzelposten' }))

    const link = await screen.findByRole('link', { name: 'BRK-1 Brake Disc' })
    expect(link).toHaveAttribute('href', item.href)
    expect(card).toHaveTextContent('Menge -2')
  })

  it('shows "Nichts fehlt" when every event is exported', async () => {
    rows = []
    renderSection()
    expect(await screen.findByText('Nichts fehlt')).toBeInTheDocument()
  })

  it('marks a kind as booked by hand and shows user and date', async () => {
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: 'Wird von Hand gebucht' }))

    expect(await screen.findByText('Wird von Hand gebucht · Ada Berg, 02.04.2026')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Markierung entfernen' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/finance/accounting-export-not-exported/mark',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ legalEntityId: 'le-1', month: '2026-03', kind: 'STOCK_CORRECTION_NO_COST' }),
      }),
    )
  })

  it('downloads the single items as CSV', async () => {
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: 'CSV' }))

    await waitFor(() => expect(downloadCsv).toHaveBeenCalled())
    const [content, fileName] = vi.mocked(downloadCsv).mock.calls[0]
    expect(fileName).toBe('stock_correction_no_cost_2026-03.csv')
    expect(content.split('\r\n')).toEqual([
      'Datum;Beleg / Teil;Partner;Menge;Betrag;Skonto',
      '15.03.2026;BRK-1 Brake Disc;;-2;ohne Kosten;',
    ])
  })

  it('offers no mark without the export permission', async () => {
    accessState.role = 'SALES'
    renderSection()
    await screen.findByTestId('not-exported-2026-03.STOCK_CORRECTION_NO_COST')
    expect(screen.queryByRole('button', { name: 'Wird von Hand gebucht' })).not.toBeInTheDocument()
  })

  it('says that the list could not be loaded', async () => {
    fetchMock.mockImplementation(() => respond({ message: 'boom' }, 500))
    renderSection()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('has English texts', async () => {
    i18n.addResourceBundle('en', 'finance', enFinance, true, true)
    await i18n.changeLanguage('en')
    try {
      renderSection()
      expect(await screen.findByRole('button', { name: 'Booked by hand' })).toBeInTheDocument()
    } finally {
      await i18n.changeLanguage('de')
    }
  })
})
