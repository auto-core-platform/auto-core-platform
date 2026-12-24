import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import { ReceivablesBadge } from './ReceivablesBadge'

const session = vi.hoisted(() => ({ role: 'ACCOUNTING' as FixtureRole }))
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
  useRetryAccess: vi.fn(),
}))
vi.mock('@/auth/use-scope-context-digest', () => ({
  useScopeContextDigest: () => 'tenant-a',
  useScopeContextReady: () => true,
  useScopeContextQuarantined: () => false,
}))

function summary(overrides: Record<string, unknown> = {}) {
  return {
    referenceDate: '2026-12-05',
    totalOutstanding: '1200.00',
    totalOverdue: '300.00',
    invoiceCount: 2,
    nonEurInvoiceCount: 0,
    buckets: [],
    ...overrides,
  }
}

function renderBadge() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ReceivablesBadge customerId={CUSTOMER_ID} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('ReceivablesBadge', () => {
  beforeEach(() => {
    session.role = 'ACCOUNTING'
    vi.mocked(fetchWithAuth).mockReset()
  })
  afterEach(cleanup)

  it('shows open and overdue amounts of the customer from the summary', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(summary())))
    renderBadge()
    const badge = await screen.findByTestId('receivables-badge')
    expect(badge).toHaveTextContent(/Offen .*1\.200,00.* davon überfällig .*300,00/)
    expect(vi.mocked(fetchWithAuth).mock.calls[0][0]).toContain(`/summary?customerId=${CUSTOMER_ID}`)
  })

  it('links to the open items of exactly this customer with a telling name', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(summary())))
    renderBadge()
    const link = await screen.findByRole('link', { name: /Offen .*1\.200,00.*überfällig .*300,00.*Offene Posten anzeigen/ })
    expect(link).toHaveAttribute('href', `/finance/receivables?customerId=${CUSTOMER_ID}`)
  })

  it('leaves out the overdue part when nothing is overdue', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(summary({ totalOverdue: '0.00' }))))
    renderBadge()
    const badge = await screen.findByTestId('receivables-badge')
    expect(badge).toHaveTextContent(/Offen .*1\.200,00/)
    expect(badge).not.toHaveTextContent('überfällig')
  })

  it('stays hidden without open invoices', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(summary({ invoiceCount: 0, totalOutstanding: '0.00', totalOverdue: '0.00' }))))
    renderBadge()
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    expect(screen.queryByTestId('receivables-badge')).not.toBeInTheDocument()
  })

  it('shows no link when the summary fails', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}', { status: 500 }))
    renderBadge()
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('does not load anything for a role without the permission', () => {
    session.role = 'SALES'
    renderBadge()
    expect(fetchWithAuth).not.toHaveBeenCalled()
    expect(screen.queryByTestId('receivables-badge')).not.toBeInTheDocument()
  })
})
