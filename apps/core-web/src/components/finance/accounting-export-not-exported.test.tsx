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

const sum = {
  month: '2026-03',
  iban: 'AT611904300234573201',
  received: '600.00',
  exported: '80.00',
  notExported: '520.00',
  difference: '0.00',
}

let rows: unknown[]
let sums: unknown[]
let items: unknown[]

function respond(body: unknown, status = 200) {
  return Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status }))
}

beforeEach(() => {
  accessState.role = 'ACCOUNTING'
  rows = [row]
  sums = []
  items = [item]
  fetchMock.mockReset()
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      rows = [{ ...row, mark: { markedByName: 'Ada Berg', markedAt: '2026-04-01T22:30:00.000Z' } }]
      return respond(null, 204)
    }
    if (url.includes('/control-sums')) return respond(sums)
    if (url.includes('/list?')) return respond(items)
    return respond(url.includes('/items') ? items : rows)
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
      'Datum;Beleg / Teil;Partner;Menge;Betrag;Skonto;Grund',
      '15.03.2026;BRK-1 Brake Disc;;-2;ohne Kosten;;',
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

  it.each([
    ['LEGACY_OPEN_ITEM_PAYMENT', 'Zahlung auf Altposten', 'RE-A-2001', 'Franz Huber', null],
    ['IGNORED_CREDIT', 'Ignorierter Zahlungseingang', 'Privat', 'Max Muster', 'Private Einlage'],
    ['OVERPAYMENT_REST', 'Rest einer Überzahlung', 'RE-1', 'Max Muster', null],
  ])('lists %s with partner, reference, date and amount', async (kind, label, reference, party, reason) => {
    rows = [{ ...row, kind, total: '40.00', withoutCostCount: 0 }]
    items = [{ ...item, reference, party, reason, quantity: null, amount: '40.00' }]
    renderSection()
    const card = await screen.findByTestId(`not-exported-2026-03.${kind}`)
    expect(card).toHaveTextContent(label)
    fireEvent.click(within(card).getByRole('button', { name: 'Einzelposten' }))

    await screen.findByRole('link', { name: reference })
    expect(card).toHaveTextContent(['15.03.2026', party, reason].filter(Boolean).join(' · '))
    expect(card).toHaveTextContent('40,00')
  })

  it('shows a control total that fits without a warning', async () => {
    sums = [sum]
    renderSection()
    const card = await screen.findByTestId('control-sum-2026-03.AT611904300234573201')
    expect(card).toHaveTextContent('März 2026 · AT61 1904 3002 3457 3201')
    expect(card).toHaveTextContent(/Eingang laut Bank.*600,00/)
    expect(card).toHaveTextContent(/Differenz.*0,00/)
    expect(screen.queryByText('Summe passt nicht')).not.toBeInTheDocument()
  })

  it('warns about a difference and does not say that nothing is missing', async () => {
    rows = []
    sums = [{ ...sum, difference: '80.00' }]
    renderSection()
    expect(await screen.findByRole('alert')).toHaveTextContent('Summe passt nicht')
    expect(screen.queryByText('Nichts fehlt')).not.toBeInTheDocument()
  })

  it('downloads the whole list with the control total for the tax adviser', async () => {
    rows = [{ ...row, kind: 'IGNORED_CREDIT' }]
    items = [
      { ...item, kind: 'IGNORED_CREDIT', reference: 'Privat', reason: 'Private Einlage', quantity: null, amount: '30.00' },
      { ...item, id: 'tx-2', kind: 'IGNORED_CREDIT', reference: 'Bonus', reasonCode: 'SUPPLIER_BONUS', quantity: null, amount: '90.00' },
    ]
    sums = [sum]
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: 'Gesamte Liste (CSV)' }))

    await waitFor(() => expect(downloadCsv).toHaveBeenCalled())
    const [content, fileName] = vi.mocked(downloadCsv).mock.calls.at(-1)!
    expect(fileName).toBe('not-exported_2026-03-01_2026-03-31.csv')
    expect(content.split('\r\n')).toEqual([
      'Art;Monat;Datum;Beleg / Teil;Partner;Menge;Betrag;Skonto;Grund',
      'Ignorierter Zahlungseingang;2026-03;15.03.2026;Privat;;;30,00;;Private Einlage',
      'Ignorierter Zahlungseingang;2026-03;15.03.2026;Bonus;;;90,00;;Lieferantenbonus',
      '',
      'Kontrollsumme Bank',
      'Monat;Bankkonto;Eingang laut Bank;Exportiert;Nicht exportiert;Differenz',
      '2026-03;AT611904300234573201;600,00;80,00;520,00;0,00',
    ])
    const itemCalls = fetchMock.mock.calls.map(([url]) => url as string).filter((url) => /\/(list|items)\?/.test(url))
    expect(itemCalls).toEqual([
      '/api/finance/accounting-export-not-exported/list?legalEntityId=le-1&dateFrom=2026-03-01&dateTo=2026-03-31',
    ])
  })

  it('says that the control total could not be loaded', async () => {
    fetchMock.mockImplementation((url: string) =>
      url.includes('/control-sums') ? respond({ message: 'boom' }, 500) : respond(rows),
    )
    rows = []
    renderSection()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByText('Kontrollsumme Bank')).not.toBeInTheDocument()
    expect(screen.queryByText('Nichts fehlt')).not.toBeInTheDocument()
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
