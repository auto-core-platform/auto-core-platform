import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import { OverdueInvoicesHint } from './OverdueInvoicesHint'

const session = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
  useRetryAccess: vi.fn(),
}))

const FLAG_URL = '/api/finance/legacy-open-items/customers/c1/overdue-flag'

const answer = (has_overdue: boolean, status = 200, as_of: string | null = null) =>
  vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ customer_id: 'c1', has_overdue, as_of }), { status }))

function renderHint({ customerId }: { customerId?: string } = { customerId: 'c1' }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <OverdueInvoicesHint customerId={customerId} />
    </QueryClientProvider>,
  )
  return client
}

const settled = (client: QueryClient) => waitFor(() => expect(client.isFetching()).toBe(0))
const hint = () => screen.queryByTestId('overdue-invoices-hint')

describe('OverdueInvoicesHint', () => {
  beforeEach(() => {
    session.role = 'SALES'
    vi.mocked(fetchWithAuth).mockReset()
  })
  afterEach(cleanup)

  it('shows SALES one amount-free hint', async () => {
    answer(true)
    renderHint()
    expect(await screen.findByTestId('overdue-invoices-hint')).toHaveTextContent('Überfällige Rechnungen – Buchhaltung klären')
    expect(hint()).not.toHaveTextContent(/\d/)
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
    expect(fetchWithAuth).toHaveBeenCalledWith(FLAG_URL)
  })

  it('names the snapshot date of legacy items, still without amounts', async () => {
    answer(true, 200, '2026-07-22')
    renderHint()
    expect(await screen.findByTestId('overdue-invoices-hint')).toHaveTextContent(
      'Überfällige Rechnungen – Buchhaltung klären · Vorsystem-Stand 22. Juli 2026',
    )
    expect(hint()).not.toHaveTextContent(/€|EUR|\d,\d{2}/)
  })

  it.each([
    { name: 'nothing is overdue', status: 200 },
    { name: 'the request fails', status: 500 },
  ])('shows nothing when $name', async ({ status }) => {
    answer(false, status)
    const client = renderHint()
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    await settled(client)
    expect(hint()).not.toBeInTheDocument()
  })

  it.each<FixtureRole>(['OWNER', 'ADMIN', 'ACCOUNTING', 'TECH'])('does not ask for %s', (role) => {
    session.role = role
    renderHint()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('does not ask before a customer is picked', () => {
    renderHint({})
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
