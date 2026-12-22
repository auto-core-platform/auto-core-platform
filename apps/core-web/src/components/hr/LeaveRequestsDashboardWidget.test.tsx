import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { registerGermanUiForTests } from '@/test/german-ui'
import { LeaveRequestsDashboardWidget } from './LeaveRequestsDashboardWidget'

registerGermanUiForTests()

const state = vi.hoisted(() => ({
  role: 'ADMIN' as FixtureRole,
  pending: [] as { id: string }[],
  notices: [] as { id: string }[],
  isLoading: false,
  isError: false,
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(state.role) }))
vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/i18n')>()),
  useLazyNamespaceBundleReady: () => ({ status: 'ready', retry: vi.fn() }),
}))
vi.mock('@/api/hr', () => ({
  usePendingLeave: (enabled: boolean) => ({
    data: enabled ? state.pending : undefined,
    isLoading: state.isLoading,
    isError: state.isError,
    refetch: vi.fn(),
  }),
  useManagerLeaveNotices: (enabled: boolean) => ({
    data: enabled ? state.notices : undefined,
    refetch: vi.fn(),
  }),
}))

afterEach(() => {
  cleanup()
  state.role = 'ADMIN'
  state.pending = []
  state.notices = []
  state.isLoading = false
  state.isError = false
})

function renderWidget() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <LeaveRequestsDashboardWidget />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('LeaveRequestsDashboardWidget', () => {
  it('links to /hr/leave and shows open requests count and employee cancellation notice', () => {
    state.pending = [{ id: 'l-1' }, { id: 'l-2' }]
    state.notices = [{ id: 'n-1' }]
    renderWidget()

    expect(screen.getByRole('link', { name: 'Urlaubsanträge' })).toHaveAttribute('href', '/hr/leave')
    expect(screen.getByTestId('leave-requests-dashboard-count')).toHaveTextContent('2')
    expect(screen.getByTestId('leave-cancelled-dashboard-notice')).toHaveTextContent(
      '1 genehmigter Urlaub storniert',
    )
  })

  it.each<FixtureRole>(['SALES', 'ACCOUNTING', 'DEMO', 'TECH'])(
    'is hidden for %s without hr.leave.decide',
    (role) => {
      state.role = role
      state.pending = [{ id: 'l-1' }]
      renderWidget()
      expect(screen.queryByRole('link', { name: 'Urlaubsanträge' })).not.toBeInTheDocument()
    },
  )
})
