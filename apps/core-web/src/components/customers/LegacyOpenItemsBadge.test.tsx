import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import { LegacyOpenItemsBadge } from './LegacyOpenItemsBadge'

const session = vi.hoisted(() => ({ role: 'ADMIN' as FixtureRole }))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
  useRetryAccess: vi.fn(),
}))

function summary(overrides: Record<string, unknown> = {}) {
  return {
    customer_id: 'c1',
    as_of: '2026-11-01',
    count: 2,
    overdue_count: 1,
    net_open_amount: '58.00',
    currency: 'EUR',
    ...overrides,
  }
}

function renderBadge() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <LegacyOpenItemsBadge customerId='c1' />
    </QueryClientProvider>,
  )
}

describe('LegacyOpenItemsBadge', () => {
  beforeEach(() => {
    session.role = 'ADMIN'
    vi.mocked(fetchWithAuth).mockReset()
  })
  afterEach(cleanup)

  it('shows the net open amount of the customer', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(summary())))
    renderBadge()
    const badge = await screen.findByTestId('legacy-open-items-badge')
    expect(badge).toHaveTextContent(/58/)
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/finance/legacy-open-items/customers/c1/summary')
  })

  it('renders nothing when the customer has no legacy items', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      new Response(JSON.stringify(summary({ count: 0, overdue_count: 0, net_open_amount: '0.00' }))),
    )
    renderBadge()
    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenCalledWith('/api/finance/legacy-open-items/customers/c1/summary'),
    )
    expect(screen.queryByTestId('legacy-open-items-badge')).not.toBeInTheDocument()
  })

  it('shows an amount-free overdue hint for SALES without calling the summary', async () => {
    session.role = 'SALES'
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ customer_id: 'c1', has_overdue: true })))
    renderBadge()
    const hint = await screen.findByTestId('legacy-overdue-flag')
    expect(hint).toHaveTextContent(/Buchhaltung/)
    expect(hint).not.toHaveTextContent(/\d/)
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/finance/legacy-open-items/customers/c1/overdue-flag')
    expect(screen.queryByTestId('legacy-open-items-badge')).not.toBeInTheDocument()
  })

  it('shows nothing for SALES when the customer has no overdue legacy items', async () => {
    session.role = 'SALES'
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ customer_id: 'c1', has_overdue: false })))
    renderBadge()
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('legacy-overdue-flag')).not.toBeInTheDocument()
  })

  it('shows nothing for SALES when the flag request fails', async () => {
    session.role = 'SALES'
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}', { status: 500 }))
    renderBadge()
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('legacy-overdue-flag')).not.toBeInTheDocument()
  })

  it('does not request anything for a role without customer access', () => {
    session.role = 'TECH'
    renderBadge()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
