import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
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
    debit_count: 2,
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
      <MemoryRouter>
        <LegacyOpenItemsBadge customerId='c1' />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('LegacyOpenItemsBadge', () => {
  beforeEach(() => {
    session.role = 'ADMIN'
    vi.mocked(fetchWithAuth).mockReset()
  })
  afterEach(cleanup)

  it.each<FixtureRole>(['OWNER', 'ADMIN', 'ACCOUNTING'])('shows the net open amount for %s without the flag request', async (role) => {
    session.role = role
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(summary())))
    renderBadge()
    const badge = await screen.findByTestId('legacy-open-items-badge')
    expect(badge).toHaveTextContent(/58/)
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/finance/legacy-open-items/customers/c1/summary')
    expect(fetchWithAuth).not.toHaveBeenCalledWith(expect.stringContaining('/overdue-flag'))
  })

  it('shows a short badge (max 60 chars) linking to the filtered list, details in title and accessible name', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(summary({ count: 3, overdue_count: 2, as_of: '2026-11-30' }))))
    renderBadge()
    const badge = await screen.findByRole('link', { name: /3 Posten, davon 2 überfällig, Stand .*30/ })
    expect(badge).toHaveAttribute('href', '/finance/legacy-open-items?customerId=c1')
    expect(badge).toHaveAttribute('title', expect.stringMatching(/3 Posten, davon 2 überfällig, Stand .*30/))
    const visible = badge.querySelector('span:not(.sr-only)')?.textContent ?? ''
    expect(visible).toMatch(/^Vorsystem offen: .*58.* \(2 überfällig\)$/)
    expect(visible.length).toBeLessThanOrEqual(60)
  })

  it('says that the date is the oldest one when the legal entities have different dates', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(summary({ mixed_as_of: true }))))
    renderBadge()
    const badge = await screen.findByTestId('legacy-open-items-badge')
    expect(badge).toHaveAttribute('title', expect.stringMatching(/ältester Stand .*01/))
    expect(screen.getByTestId('legacy-open-items-badge-oldest')).toHaveTextContent(/^Ältester Stand: 01\. Nov\. 2026$/)
  })

  it('omits the overdue hint and uses the neutral style when nothing is overdue', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(summary({ overdue_count: 0 }))))
    renderBadge()
    const badge = await screen.findByTestId('legacy-open-items-badge')
    expect(screen.queryByTestId('legacy-open-items-badge-oldest')).not.toBeInTheDocument()
    expect(badge).toHaveClass('bg-secondary')
    expect(badge.querySelector('span:not(.sr-only)')?.textContent).not.toMatch(/überfällig/)
  })

  it.each([
    { name: 'a credit with an item to offset', overrides: { net_open_amount: '-485.00', debit_count: 1 }, label: /^Vorsystem: Guthaben .*485,00.*, 1 Posten zu verrechnen$/ },
    { name: 'a credit with nothing to offset', overrides: { net_open_amount: '-120.00', debit_count: 0, overdue_count: 0 }, label: /^Vorsystem: Guthaben .*120,00$/ },
    { name: 'a zero balance with an item to offset', overrides: { net_open_amount: '0.00', debit_count: 1 }, label: /^Vorsystem: ausgeglichen, 1 Posten zu verrechnen$/ },
    { name: 'a zero balance with only settled items', overrides: { net_open_amount: '0.00', debit_count: 0, overdue_count: 0 }, label: /^Vorsystem offen: .*0,00$/ },
  ])('shows a neutral badge for $name', async ({ overrides, label }) => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(summary(overrides))))
    renderBadge()
    const badge = await screen.findByTestId('legacy-open-items-badge')
    expect(badge).toHaveClass('bg-secondary')
    expect(badge.querySelector('span:not(.sr-only)')?.textContent).toMatch(label)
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

  it('renders nothing and requests nothing for SALES, who gets the shared overdue hint instead', () => {
    session.role = 'SALES'
    renderBadge()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('does not request anything for a role without customer access', () => {
    session.role = 'TECH'
    renderBadge()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
