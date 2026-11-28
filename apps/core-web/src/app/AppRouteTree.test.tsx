import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthSession } from '@/api/auth-session'
import { AppRoutes } from './AppRouteTree'
import { registerGermanUiForTests } from '@/test/german-ui'
import deCommon from '../../../../locales/de/common.json'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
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
    PickerlDueList: () => <div>PickerlDueList</div>,
    NotFoundPage: () => <div>Seite nicht gefunden</div>,
  }
})

afterEach(() => {
  cleanup()
  mocks.sessionQuery = { data: undefined, isPending: true, isLoading: false }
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

  it.each([
    ['flag is off', { bankReconciliationEnabled: false, activeRole: 'ADMIN' as const }],
    ['role is not ADMIN or OWNER', { bankReconciliationEnabled: true, activeRole: 'SALES' as const }],
  ])('shows 404 on /finance/bank-reconciliation when session is settled and %s', (_case, session) => {
    mocks.sessionQuery = { data: session, isPending: false, isLoading: false }

    renderRoute('/finance/bank-reconciliation')

    expect(screen.getByText('Seite nicht gefunden')).toBeInTheDocument()
    expect(screen.queryByText('BankReconciliationPage')).not.toBeInTheDocument()
  })

  it.each(['ADMIN' as const, 'OWNER' as const])(
    'renders BankReconciliationPage when session is settled, flag is on, and role is %s',
    async (activeRole) => {
      mocks.sessionQuery = {
        data: { bankReconciliationEnabled: true, activeRole },
        isPending: false,
        isLoading: false,
      }

      renderRoute('/finance/bank-reconciliation')

      expect(await screen.findByText('BankReconciliationPage')).toBeInTheDocument()
      expect(screen.queryByText('Seite nicht gefunden')).not.toBeInTheDocument()
    },
  )

  it('shows loading state on /vehicles/pickerl-due while session is pending, never 404', () => {
    mocks.sessionQuery = { data: undefined, isPending: true, isLoading: false }

    renderRoute('/vehicles/pickerl-due')

    expect(screen.getByText(deCommon.pageLoader.loading)).toBeInTheDocument()
    expect(screen.queryByText('Seite nicht gefunden')).not.toBeInTheDocument()
  })
})
