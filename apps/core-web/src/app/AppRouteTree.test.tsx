import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthSession } from '@/api/auth-session'
import { AppRoutes } from './AppRouteTree'
import { registerGermanUiForTests } from '@/test/german-ui'
import { accessForRole } from '@/access/test-access'
import deCommon from '../../../../locales/de/common.json'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  role: null as 'ADMIN' | 'OWNER' | 'SALES' | 'ACCOUNTING' | null,
  accessReady: true,
  sessionQuery: {
    data: undefined as Partial<AuthSession> | undefined,
    isPending: true,
    isLoading: false,
  },
}))

vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => mocks.sessionQuery,
}))

vi.mock('@/access/use-access', async () => {
  const { NO_ACCESS } = await import('@/access/access')
  return { useAccess: () => (mocks.accessReady ? accessForRole(mocks.role) : NO_ACCESS) }
})

vi.mock('@/features/i18n/LazyNamespaceLayout', async () => {
  const { Outlet } = await import('react-router-dom')
  return {
    LazyNamespaceLayout: () => <Outlet />,
  }
})

vi.mock('./lazy-app-pages', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./lazy-app-pages')>()
  return {
    ...actual,
    BankReconciliationPage: () => <div>BankReconciliationPage</div>,
    CollectiveInvoiceOverviewPage: () => <div>CollectiveInvoiceOverviewPage</div>,
    PickerlDueList: () => <div>PickerlDueList</div>,
    NotFoundPage: () => <div>Seite nicht gefunden</div>,
  }
})

afterEach(() => {
  cleanup()
  mocks.sessionQuery = { data: undefined, isPending: true, isLoading: false }
  mocks.role = null
  mocks.accessReady = true
})

function renderRoute(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  )
}

describe('AppRouteTree session/flag gates (AUT-1089)', () => {
  it('shows loading state on /finance/bank-reconciliation while session is pending, never 404', async () => {
    mocks.sessionQuery = { data: undefined, isPending: true, isLoading: false }

    renderRoute('/finance/bank-reconciliation')

    expect(screen.getByText(deCommon.pageLoader.loading)).toBeInTheDocument()
    expect(screen.queryByText('Seite nicht gefunden')).not.toBeInTheDocument()
    expect(screen.queryByText('BankReconciliationPage')).not.toBeInTheDocument()
  })

  it('shows 404 on /finance/bank-reconciliation when the flag is off', () => {
    mocks.sessionQuery = { data: { bankReconciliationEnabled: false }, isPending: false, isLoading: false }
    mocks.role = 'ADMIN'

    renderRoute('/finance/bank-reconciliation')

    expect(screen.getByText('Seite nicht gefunden')).toBeInTheDocument()
    expect(screen.queryByText('BankReconciliationPage')).not.toBeInTheDocument()
  })

  it('shows the no-access state, not 404, when the flag is on but the role lacks bank_reconciliation.read', () => {
    mocks.sessionQuery = { data: { bankReconciliationEnabled: true }, isPending: false, isLoading: false }
    mocks.role = 'SALES'

    renderRoute('/finance/bank-reconciliation')

    expect(screen.getByText(deCommon.access.none)).toBeInTheDocument()
    expect(screen.queryByText('Seite nicht gefunden')).not.toBeInTheDocument()
    expect(screen.queryByText('BankReconciliationPage')).not.toBeInTheDocument()
  })

  it.each(['ADMIN' as const, 'OWNER' as const, 'ACCOUNTING' as const])(
    'renders BankReconciliationPage when session is settled, flag is on, and role is %s',
    async (role) => {
      mocks.role = role
      mocks.sessionQuery = {
        data: { bankReconciliationEnabled: true },
        isPending: false,
        isLoading: false,
      }

      renderRoute('/finance/bank-reconciliation')

      expect(await screen.findByText('BankReconciliationPage')).toBeInTheDocument()
      expect(screen.queryByText('Seite nicht gefunden')).not.toBeInTheDocument()
    },
  )

  it('shows loading state on /finance/bank-reconciliation while access is not ready, never 404', () => {
    mocks.accessReady = false
    mocks.sessionQuery = { data: { bankReconciliationEnabled: true }, isPending: false, isLoading: false }

    renderRoute('/finance/bank-reconciliation')

    expect(screen.getByText(deCommon.pageLoader.loading)).toBeInTheDocument()
    expect(screen.queryByText('Seite nicht gefunden')).not.toBeInTheDocument()
  })

  it('opens /finance/collective-invoices with the flag off, but not without the permission', () => {
    mocks.sessionQuery = { data: { counterCollectiveBillingEnabled: false }, isPending: false, isLoading: false }
    mocks.role = 'ACCOUNTING'
    renderRoute('/finance/collective-invoices')
    expect(screen.getByText('CollectiveInvoiceOverviewPage')).toBeInTheDocument()

    cleanup()
    mocks.role = 'SALES'
    renderRoute('/finance/collective-invoices')
    expect(screen.getByText(deCommon.access.none)).toBeInTheDocument()
    expect(screen.queryByText('CollectiveInvoiceOverviewPage')).not.toBeInTheDocument()
  })

  it('shows loading state on /vehicles/pickerl-due while session is pending, never 404', () => {
    mocks.sessionQuery = { data: undefined, isPending: true, isLoading: false }

    renderRoute('/vehicles/pickerl-due')

    expect(screen.getByText(deCommon.pageLoader.loading)).toBeInTheDocument()
    expect(screen.queryByText('Seite nicht gefunden')).not.toBeInTheDocument()
  })

  it('renders detail fallback immediately when navigating between detail routes without opacity-0 wrapper (AUT-1114)', async () => {
    const { fireEvent } = await import('@testing-library/react')
    const { Link, Route } = await import('react-router-dom')
    const { AnimatedRouteTreeShell } = await import('./AnimatedRouteTreeShell')
    const { DetailSkeleton } = await import('@/components/ui/skeleton-presets')

    const { container } = render(
      <MemoryRouter initialEntries={['/customers/cust-1']}>
        <AnimatedRouteTreeShell layoutGroupId="test-routes">
          <Route
            path="/customers/:id"
            element={
              <div>
                <span>Customer Detail</span>
                <Link to="/sales/invoices/inv-1">Eintrag öffnen</Link>
              </div>
            }
          />
          <Route path="/sales/invoices/:id" element={<DetailSkeleton label="Rechnung wird geladen…" />} />
        </AnimatedRouteTreeShell>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('link', { name: 'Eintrag öffnen' }))

    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByText('Rechnung wird geladen…')).toBeInTheDocument()
    expect(container.querySelector('[style*="opacity: 0"]')).toBeNull()
  })
})
