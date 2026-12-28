import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import { i18n } from '@/lib/i18n'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import VendorList from './VendorList'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))

const list = deFinance.vendors.list
const http = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response
const retired = { id: 'vendor-old', name: 'Altlieferant', email: 'alt@example.test', account_number: '7', supportedBrands: [], is_active: false }

let inactiveTotal: number
let countFails: boolean
let requests: URL[]

/** Offset list (a non-cursor sort); the only supplier is deactivated. */
const LIST = '/vendors?sortField=email&sortDirection=asc'
const counts = () => requests.filter((url) => url.searchParams.get('onlyInactive') === 'true')

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{location.search}</output>
}

function renderList(entry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">
          <MemoryRouter initialEntries={[entry]}>
            <VendorList />
            <LocationProbe />
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

const showInactiveBox = () => screen.getByRole('checkbox', { name: list.showInactive })
const hint = (count: number) => list[count === 1 ? 'inactiveMatches_one' : 'inactiveMatches_other'].replace('{{count}}', String(count))

beforeEach(async () => {
  await i18n.changeLanguage('de')
  inactiveTotal = 1
  countFails = false
  requests = []
  vi.mocked(fetchWithAuth).mockImplementation(async (input) => {
    const url = new URL(String(input), 'http://127.0.0.1:3000')
    if (url.pathname !== '/api/vendors') return http([])
    requests.push(url)
    if (url.searchParams.get('onlyInactive') === 'true') {
      return countFails ? http({}, 500) : http({ data: [], meta: { total: inactiveTotal, page: 1, pageSize: 1, pageCount: inactiveTotal } })
    }
    const rows = url.searchParams.get('includeInactive') === 'true' ? [retired] : []
    return http({ data: rows, meta: { total: rows.length, page: 1, pageSize: 10, pageCount: 1 } })
  })
})

describe('supplier list with a deactivated match (AUT-3716)', () => {
  it('WHEN only a deactivated supplier matches THEN one click on the hint shows it and writes the address', async () => {
    renderList(`${LIST}&filter_name=Alt`)

    const button = await screen.findByRole('button', { name: hint(1) })
    expect(button).toHaveClass('min-h-11')
    expect(Object.fromEntries(counts()[0].searchParams)).toMatchObject({ search: 'Alt', pageSize: '1' })
    fireEvent.click(button)

    expect(await screen.findAllByText('Altlieferant')).not.toHaveLength(0)
    expect(showInactiveBox()).toBeChecked()
    expect(screen.getByTestId('location')).toHaveTextContent('includeInactive=true')
    expect(screen.queryByRole('button', { name: hint(1) })).not.toBeInTheDocument()
  })

  it('WHEN the address says includeInactive THEN the switch is on, and switching it off clears the address', async () => {
    renderList(`${LIST}&includeInactive=true`)

    expect(await screen.findAllByText('Altlieferant')).not.toHaveLength(0)
    expect(showInactiveBox()).toBeChecked()
    fireEvent.click(showInactiveBox())

    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('includeInactive'))
    expect(screen.getByTestId('location')).toHaveTextContent('sortField=email')
    expect(showInactiveBox()).not.toBeChecked()
  })

  it('WHEN several deactivated suppliers match THEN the hint is plural, in English too', async () => {
    inactiveTotal = 3
    await i18n.changeLanguage('en')
    renderList(`${LIST}&filter_name=Alt`)

    expect(await screen.findByRole('button', { name: enFinance.vendors.list.inactiveMatches_other.replace('{{count}}', '3') })).toBeInTheDocument()
  })

  it.each([
    ['there is no inactive match', () => (inactiveTotal = 0)],
    ['the count fails', () => (countFails = true)],
  ])('WHEN %s THEN no hint is shown', async (_case, arrange) => {
    arrange()
    renderList(`${LIST}&filter_name=Alt`)

    await waitFor(() => expect(counts()).toHaveLength(1))
    expect(screen.queryByRole('button', { name: hint(1) })).not.toBeInTheDocument()
  })

  it('WHEN nothing is searched THEN no inactive count is requested', async () => {
    renderList(LIST)

    await waitFor(() => expect(requests).not.toHaveLength(0))
    expect(counts()).toHaveLength(0)
  })
})
