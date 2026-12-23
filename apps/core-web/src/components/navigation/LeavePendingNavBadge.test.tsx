import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { registerGermanUiForTests } from '@/test/german-ui'
import { LeavePendingNavBadge } from './LeavePendingNavBadge'

registerGermanUiForTests()

const state = vi.hoisted(() => ({
  role: 'ADMIN' as FixtureRole,
  pending: [] as { id: string }[],
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(state.role) }))
vi.mock('@/api/hr', () => ({
  usePendingLeave: (enabled: boolean) => ({ data: enabled ? state.pending : undefined }),
}))

afterEach(() => {
  cleanup()
  state.role = 'ADMIN'
  state.pending = []
})

function renderBadge() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <LeavePendingNavBadge />
    </QueryClientProvider>,
  )
}

describe('LeavePendingNavBadge', () => {
  it('shows the open request count for managers with hr.leave.decide', () => {
    state.pending = [{ id: 'l-1' }, { id: 'l-2' }]
    renderBadge()
    const badge = screen.getByTestId('hr-leave-pending-count')
    expect(badge).toHaveTextContent('2')
    expect(badge).toHaveAttribute('aria-label', '2 offene Urlaubsanträge')
  })

  it('hides the badge when count is 0', () => {
    state.pending = []
    renderBadge()
    expect(screen.queryByTestId('hr-leave-pending-count')).not.toBeInTheDocument()
  })

  it.each<FixtureRole>(['SALES', 'ACCOUNTING', 'DEMO', 'TECH'])(
    'hides the badge for %s without hr.leave.decide',
    (role) => {
      state.role = role
      state.pending = [{ id: 'l-1' }]
      renderBadge()
      expect(screen.queryByTestId('hr-leave-pending-count')).not.toBeInTheDocument()
    },
  )
})
