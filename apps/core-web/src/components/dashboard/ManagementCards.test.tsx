import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Access } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { ReceivablesDashboardCard } from './ReceivablesDashboardCard'
import { RevenueDashboardCard } from './RevenueDashboardCard'
import { WorkshopSitesDashboardCard } from './WorkshopSitesDashboardCard'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({ fetchWithAuth: vi.fn(), access: null as Access | null }))

vi.mock('@/access/use-access', () => ({ useAccess: () => mocks.access ?? accessForRole('OWNER') }))
vi.mock('@/auth/use-scope-context-digest', () => ({
  useScopeContextDigest: () => 'digest',
  useScopeContextReady: () => true,
  useScopeContextQuarantined: () => false,
}))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { activeTenant: { id: 'tenant-1' }, activeSiteId: 'site-1' } }),
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetchWithAuth }))
vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/i18n')>()),
  useLazyNamespaceBundleReady: () => ({ status: 'ready' }),
}))

const period = (from: string, total: string, labor: string, vehicles = '0.00') => ({
  from,
  to: from.replace(/01$/, '19'),
  total,
  labor,
  parts: '200.00',
  vehicles,
  other: '0.00',
})
const REVENUE = { siteCount: 2, current: period('2026-12-01', '1200.00', '1000.00', '3600.00'), previous: period('2026-11-01', '900.00', '700.00', '2800.00') }
const SUMMARY = { invoiceCount: 45, nonEurInvoiceCount: 0, totalOutstanding: '200000.00', totalOverdue: '105224.16' }
const SITES = [
  { id: 'site-1', name: 'Wien' },
  { id: 'site-2', name: 'Graz' },
]
const totals = (utilisation: string) => ({ totals: { utilisation_percent: utilisation, productivity_percent: null, sold_hours: '10.00', closed_orders: 3, labor_net_revenue: '500.00' } })

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function answer(overrides: { revenue?: () => Response; summary?: () => Response; sites?: unknown } = {}) {
  mocks.fetchWithAuth.mockImplementation(async (url: string) => {
    if (url.includes('dashboard-revenue')) return overrides.revenue?.() ?? json(REVENUE)
    if (url.includes('receivables/summary')) return overrides.summary?.() ?? json(SUMMARY)
    if (url.includes('me/sites')) return json(overrides.sites ?? SITES)
    return json(totals(url.includes('siteId=site-1') ? '82.60' : '70.50'))
  })
}

function renderCard(card: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{card}</MemoryRouter>
    </QueryClientProvider>,
  )
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
const requests = () => mocks.fetchWithAuth.mock.calls.map(([url]) => url as string)

afterEach(() => {
  mocks.access = null
  cleanup()
  vi.clearAllMocks()
})

describe('revenue card (AUT-2862)', () => {
  it('shows total and kinds against the previous month', async () => {
    answer()
    renderCard(<RevenueDashboardCard />)

    expect(await screen.findByTestId('revenue-total')).toHaveTextContent(/1\.200,00/)
    expect(screen.getByTestId('revenue-total')).toHaveTextContent(/900,00/)
    // The comparison is named once, by the column headers.
    expect(screen.getByRole('columnheader', { name: 'Vormonat' })).toBeInTheDocument()
    expect(screen.getAllByText(/Vormonat/)).toHaveLength(1)
    expect(within(screen.getByTestId('revenue-labor')).getByText(/1\.000,00/)).toBeInTheDocument()
    expect(within(screen.getByTestId('revenue-labor')).getByText(/700,00/)).toBeInTheDocument()
    expect(screen.getByRole('rowheader', { name: 'Fahrzeuge' })).toBeInTheDocument()
    expect(screen.getByTestId('revenue-vehicles')).toHaveTextContent(/3\.600,00.*2\.800,00/)
  })

  it('says so when neither period has revenue', async () => {
    const none = { ...period('2026-12-01', '0.00', '0.00'), parts: '0.00' }
    answer({ revenue: () => json({ siteCount: 1, current: none, previous: none }) })
    renderCard(<RevenueDashboardCard />)

    expect(await screen.findByText('Noch kein Umsatz')).toBeInTheDocument()
  })

  it('offers a retry on failure and recovers', async () => {
    let failing = true
    answer({ revenue: () => (failing ? json({}, 500) : json(REVENUE)) })
    renderCard(<RevenueDashboardCard />)

    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' })
    expect(screen.queryByText(/0,00/)).not.toBeInTheDocument()
    failing = false
    fireEvent.click(retry)
    expect(await screen.findByTestId('revenue-total')).toBeInTheDocument()
  })

  it.each(['TECH', 'ACCOUNTING'] as const)('is hidden and sends no request for %s', async (role) => {
    mocks.access = accessForRole(role)
    answer()
    renderCard(<RevenueDashboardCard />)

    await settle()
    expect(screen.queryByTestId('dashboard-revenue')).not.toBeInTheDocument()
    expect(requests()).toEqual([])
  })
})

describe('receivables card (AUT-2862)', () => {
  it('shows open and overdue amounts, each linking to the open items', async () => {
    answer()
    renderCard(<ReceivablesDashboardCard />)

    const overdue = await screen.findByTestId('receivables-overdue')
    expect(overdue).toHaveTextContent(/105\.224,16/)
    expect(overdue).toHaveAttribute('href', '/finance/receivables?overdueOnly=true')
    expect(screen.getByTestId('receivables-open')).toHaveTextContent(/200\.000,00/)
    expect(screen.getByTestId('receivables-open')).toHaveAttribute('href', '/finance/receivables')
  })

  it('says so when nothing is open', async () => {
    answer({ summary: () => json({ ...SUMMARY, invoiceCount: 0 }) })
    renderCard(<ReceivablesDashboardCard />)

    expect(await screen.findByText('Keine offenen Rechnungen')).toBeInTheDocument()
  })

  it('names foreign currency invoices that are not in the sums', async () => {
    answer({ summary: () => json({ ...SUMMARY, nonEurInvoiceCount: 2 }) })
    renderCard(<ReceivablesDashboardCard />)

    expect(await screen.findByText('2 Rechnungen in Fremdwährung fehlen')).toBeInTheDocument()
  })

  it('offers a retry on failure', async () => {
    answer({ summary: () => json({}, 500) })
    renderCard(<ReceivablesDashboardCard />)

    expect(await screen.findByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument()
  })

  it('is hidden and sends no request for SALES', async () => {
    mocks.access = accessForRole('SALES')
    answer()
    renderCard(<ReceivablesDashboardCard />)

    await settle()
    expect(screen.queryByTestId('dashboard-receivables')).not.toBeInTheDocument()
    expect(requests()).toEqual([])
  })
})

describe('workshop sites card (AUT-2862)', () => {
  it('shows total revenue instead of labour revenue and says why figures are hidden (AUT-3975)', async () => {
    mocks.fetchWithAuth.mockImplementation((url: string) => {
      if (url.includes('me/sites')) return Promise.resolve(json(SITES))
      return Promise.resolve(json({ totals: { figures_hidden: true, utilisation_percent: null, productivity_percent: null, sold_hours: null, labor_net_revenue: null, net_revenue: '4321.00', closed_orders: 3 } }))
    })
    renderCard(<WorkshopSitesDashboardCard />)
    await settle()
    expect(screen.getAllByText('Ausgeblendet: weniger als 3 Personen.')).toHaveLength(2)
    expect(screen.getAllByText('Umsatz netto')).toHaveLength(2)
    expect(screen.queryByText('Arbeit netto')).not.toBeInTheDocument()
  })

  it('shows every site side by side, each asking for its own figures', async () => {
    answer()
    renderCard(<WorkshopSitesDashboardCard />)

    expect(await screen.findByText(/82,6/)).toBeInTheDocument()
    expect(await screen.findByText(/70,5/)).toBeInTheDocument()
    expect(screen.getAllByTestId('workshop-site-column')).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'Graz' }).getAttribute('href')).toContain('siteId=site-2')
  })

  it('hides amounts without the revenue permission', async () => {
    const permissions = new Set(accessForRole('OWNER').permissions)
    permissions.delete('report.revenue.read')
    mocks.access = { ...accessForRole('OWNER'), permissions }
    answer()
    renderCard(<WorkshopSitesDashboardCard />)

    await screen.findByText(/82,6/)
    expect(screen.queryByText(/500,00/)).not.toBeInTheDocument()
  })

  it('stays away with a single site', async () => {
    answer({ sites: [SITES[0]] })
    renderCard(<WorkshopSitesDashboardCard />)

    await waitFor(() => expect(requests()).toHaveLength(1))
    await settle()
    expect(screen.queryByTestId('dashboard-workshop-sites')).not.toBeInTheDocument()
  })

  it('offers a retry for a site whose report fails, keeping the other', async () => {
    mocks.fetchWithAuth.mockImplementation(async (url: string) => {
      if (url.includes('me/sites')) return json(SITES)
      return url.includes('siteId=site-2') ? json({}, 500) : json(totals('82.60'))
    })
    renderCard(<WorkshopSitesDashboardCard />)

    expect(await screen.findByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument()
    expect(await screen.findByText(/82,6/)).toBeInTheDocument()
  })

  it('is hidden and sends no request without the KPI permission', async () => {
    mocks.access = accessForRole('ACCOUNTING')
    answer()
    renderCard(<WorkshopSitesDashboardCard />)

    await settle()
    expect(requests()).toEqual([])
  })
})
