/**
 * AUT-222: Authenticated unknown routes show a 404 page inside the app shell.
 */

import { accessForRole } from '@/access/test-access'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import deHr from '../../../locales/de/hr.json'
import App from './App'

const mockUseAuth = vi.fn()
const mockUseAuthSession = vi.fn()
const mockUseSwitchTenant = vi.fn()

vi.mock('@/pages/sales/InvoiceBacklogPanel', () => ({ InvoiceBacklogPanel: () => null }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => mockUseAuth(),
  useOptionalAuth: () => mockUseAuth(),
}))

vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: (...args: unknown[]) => mockUseAuthSession(...args),
  useSwitchTenant: () => mockUseSwitchTenant(),
}))

vi.mock('@/pages/LoginPage', () => ({
  default: () => <div>Sign in card</div>,
}))

vi.mock('@/features/realtime/RealtimeDashboardSyncProvider', () => ({
  RealtimeDashboardSyncProvider: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('./pages/workshop/WorkshopPickList', () => ({
  default: () => <div>Parts pick queue</div>,
}))

vi.mock('./pages/vehicle-stock/VehicleStockList', () => ({
  default: () => <div>Vehicle Stock List</div>,
}))

vi.mock('./pages/sales/InvoiceListPage', () => ({
  default: () => <div>Sales Invoices List</div>,
}))

function renderAtPath(pathname: string) {
  window.history.pushState({}, '', pathname)

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>,
  )
}

const sessionData = {
  platformRole: null,
  activeTenant: { id: 't1', name: 'Test', slug: 'test' },
  activeRole: 'ADMIN' as const,
  memberships: [],
  // AUT-979: without a session site the shell waits for the site list and then asks for a site.
  activeSiteId: 'site-1',
}

describe('App authenticated unknown routes (AUT-222)', () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue({
      user: { uid: 'u1', email: 'admin@test.com' },
      loading: false,
      signOutUser: vi.fn(),
    })
    mockUseAuthSession.mockReturnValue({
      isLoading: false,
      data: sessionData,
    })
    mockUseSwitchTenant.mockReturnValue({
      isPending: false,
      mutateAsync: vi.fn(),
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    window.history.pushState({}, '', '/')
  })

  it('shows a 404 page inside the app shell for unknown routes', async () => {
    renderAtPath('/this-route-does-not-exist-qa')

    expect(await screen.findByRole('heading', { name: 'Seite nicht gefunden' }, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByText('ACP')).toBeInTheDocument()
  })

  // Regression guard: with pickerl57a off the Pickerl route rendered a blank shell instead of the shared 404.
  it('shows the shared 404 for the Pickerl due list when pickerl57a is unavailable', async () => {
    renderAtPath(APP_ROUTE_PATHS.vehiclePickerlDue)

    expect(await screen.findByRole('heading', { name: 'Seite nicht gefunden' }, { timeout: 5000 })).toBeInTheDocument()
  })

  it('redirects /invoices to the sales invoices list (AUT-311)', async () => {
    renderAtPath('/invoices')

    await waitFor(
      () => {
        expect(screen.getByText('Sales Invoices List')).toBeInTheDocument()
      },
      { timeout: 5000 },
    )
    expect(window.location.pathname).toBe(APP_ROUTE_PATHS.salesInvoices)
  })

  it('redirects /finance/invoices to the sales invoices list (AUT-311)', async () => {
    renderAtPath('/finance/invoices')

    await waitFor(
      () => {
        expect(screen.getByText('Sales Invoices List')).toBeInTheDocument()
      },
      { timeout: 5000 },
    )
    expect(window.location.pathname).toBe(APP_ROUTE_PATHS.salesInvoices)
  })

  it('redirects /workshop/pick to the pick list', async () => {
    renderAtPath('/workshop/pick')

    await waitFor(
      () => {
        expect(screen.getByText('Parts pick queue')).toBeInTheDocument()
      },
      { timeout: 5000 },
    )
    expect(window.location.pathname).toBe(APP_ROUTE_PATHS.workshopPickList)
  })

  it('redirects /vehicles/stock to vehicle stock (AUT-289)', async () => {
    renderAtPath('/vehicles/stock')

    await waitFor(
      () => {
        expect(screen.getByText('Vehicle Stock List')).toBeInTheDocument()
      },
      { timeout: 5000 },
    )
    expect(window.location.pathname).toBe(APP_ROUTE_PATHS.vehicleStock)
  })

  it('loads the HR module at /hr', async () => {
    renderAtPath('/hr')

    expect(
      await screen.findByRole('button', { name: deHr.employees.createButton }, { timeout: 10000 }),
    ).toBeInTheDocument()
    expect(screen.getByText('ACP')).toBeInTheDocument()
  }, 15000)
})
