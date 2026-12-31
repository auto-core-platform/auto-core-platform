import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import type { UnbilledDeliveries, UnbilledDeliveriesPage } from '@/api/invoice-backlog'
import { deSales } from '@/test/de-sales'
import { registerGermanUiForTests } from '@/test/german-ui'
import deCommon from '../../../../../locales/de/common.json'
import { UnbilledDeliveriesPanel } from './UnbilledDeliveriesPanel'

const auth = vi.hoisted(() => ({ role: 'ACCOUNTING' as 'ACCOUNTING' | 'SALES' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))

registerGermanUiForTests()

const T = deSales.invoices.list.delivered
const BACKLOG = deSales.invoices.list.backlog
const OPEN_ALL = deSales.invoices.collective.overview.openAll
const fetchMock = vi.mocked(fetchWithAuth)

const row = (overrides: Partial<UnbilledDeliveries> = {}): UnbilledDeliveries => ({
  recipient_customer_id: 'cust-1',
  customer_name: 'Muster GmbH',
  site_id: 'site-1',
  site_name: 'Wien',
  month: '2026-10',
  delivery_count: 3,
  net: '150.00',
  gross: '180.00',
  oldest_delivery_date: '2026-10-05',
  age_days: 28,
  month_finished: true,
  ...overrides,
})

const answer = (groups: UnbilledDeliveries[], place: Partial<UnbilledDeliveriesPage> = {}) => {
  const body: UnbilledDeliveriesPage = { groups, page: 1, page_count: 1, group_count: groups.length, ...place }
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <UnbilledDeliveriesPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  )

beforeEach(() => {
  auth.role = 'ACCOUNTING'
  fetchMock.mockReset()
})
afterEach(cleanup)

describe('UnbilledDeliveriesPanel (AUT-4530)', () => {
  it('WHEN deliveries wait THEN each row names customer, site, month, count, age and amounts', async () => {
    fetchMock.mockResolvedValue(answer([row(), row({ month: '2026-11', delivery_count: 1, age_days: 1, month_finished: false })]))
    show()

    expect(screen.getByRole('status')).toBeInTheDocument()
    const [finished, running] = await screen.findAllByRole('listitem')
    expect(screen.queryByRole('status')).toBeNull()
    for (const text of ['Muster GmbH', 'Wien', 'Monat 10/2026', '3 Lieferungen', 'seit 28 Tagen', '150,00', '180,00', T.monthFinished]) {
      expect(finished).toHaveTextContent(text)
    }
    expect(running).toHaveTextContent('1 Lieferung · seit 1 Tag')
    expect(within(running).queryByText(T.monthFinished)).toBeNull()
  })

  it('WHEN the member may issue collective invoices THEN each row leads to its preview (AUT-4537) and one link to all of them (AUT-4540)', async () => {
    fetchMock.mockResolvedValue(answer([row(), row({ month: '2026-11' })]))
    show()
    const links = await screen.findAllByRole('link', { name: /^Sammelrechnung für Muster GmbH, Wien/ })
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/sales/invoices/collective?customer=cust-1&site=site-1&month=2026-10',
      '/sales/invoices/collective?customer=cust-1&site=site-1&month=2026-11',
    ])
    expect(screen.getByRole('link', { name: OPEN_ALL })).toHaveAttribute('href', '/finance/collective-invoices')
  })

  it('WHEN the member may not issue them THEN the rows only inform', async () => {
    auth.role = 'SALES'
    fetchMock.mockResolvedValue(answer([row()]))
    show()
    expect(await screen.findByRole('listitem')).toHaveTextContent('Muster GmbH')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('WHEN more than 50 groups wait THEN SALES reaches group 51 on page 2 (AUT-4540)', async () => {
    auth.role = 'SALES'
    const groups = Array.from({ length: 51 }, (_, index) => row({ recipient_customer_id: `cust-${index + 1}`, customer_name: `Kunde ${index + 1}` }))
    fetchMock.mockImplementation((url) =>
      Promise.resolve(
        String(url).endsWith('page=2')
          ? answer(groups.slice(50), { page: 2, page_count: 2, group_count: 51 })
          : answer(groups.slice(0, 50), { page_count: 2, group_count: 51 }),
      ),
    )
    show()
    expect(await screen.findAllByRole('listitem')).toHaveLength(50)
    expect(screen.queryByText('Kunde 51')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.next }))

    expect(await screen.findByText('Kunde 51')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/sales/invoices/unbilled-deliveries?page=1',
      '/api/sales/invoices/unbilled-deliveries?page=2',
    ])
  })

  it('WHEN the rows cannot be loaded THEN the panel says so and loads them again on request (AUT-4540)', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ message: 'boom' }), { status: 500 }))
    show()
    expect(await screen.findByRole('alert')).toHaveTextContent(BACKLOG.loadFailed)
    expect(screen.queryByRole('listitem')).toBeNull()

    fetchMock.mockResolvedValueOnce(answer([row()]))
    fireEvent.click(screen.getByRole('button', { name: BACKLOG.retry }))

    expect(await screen.findByRole('listitem')).toHaveTextContent('Muster GmbH')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
