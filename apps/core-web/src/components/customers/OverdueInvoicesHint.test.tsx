import type { ReactNode } from 'react'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import { IntakePaymentHint, OverdueInvoicesHint } from './OverdueInvoicesHint'
import { useOverdueCustomers } from './use-overdue-customers'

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

function renderWithClient(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}>{children}</QueryClientProvider>)
  return client
}

describe('IntakePaymentHint', () => {
  beforeEach(() => vi.mocked(fetchWithAuth).mockReset())
  afterEach(cleanup)

  it.each<FixtureRole>(['SALES', 'ADMIN', 'ACCOUNTING'])('shows the hint to %s, who has no amounts badge in the intake', async (role) => {
    session.role = role
    answer(true)
    renderWithClient(<IntakePaymentHint customer={{ id: 'c1' }} />)
    expect(await screen.findByTestId('overdue-invoices-hint')).toBeInTheDocument()
  })

  it.each([
    { role: 'TECH' as const, customer: { id: 'c1' } },
    { role: 'SALES' as const, customer: null },
  ])('does not ask for $role with customer $customer', ({ role, customer }) => {
    session.role = role
    renderWithClient(<IntakePaymentHint customer={customer} />)
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})

describe('useOverdueCustomers', () => {
  function List({ ids }: { ids: (string | undefined)[] }) {
    const overdue = useOverdueCustomers(ids)
    return <output>{[...overdue.values()].map((customer) => `${customer.customer_id} ${customer.as_of}`).join()}</output>
  }
  const flags = (status = 200) =>
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ customers: [{ customer_id: 'c2', as_of: '2026-07-22' }] }), { status }))

  beforeEach(() => {
    session.role = 'SALES'
    vi.mocked(fetchWithAuth).mockReset()
  })
  afterEach(cleanup)

  it('loads the whole list in one request, without duplicates', async () => {
    flags()
    renderWithClient(<List ids={['c2', 'c1', undefined, 'c2']} />)
    expect(await screen.findByText('c2 2026-07-22')).toBeInTheDocument()
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/finance/legacy-open-items/overdue-flags?customerIds=c1,c2')
  })

  it('flags nobody when the request fails', async () => {
    flags(500)
    const client = renderWithClient(<List ids={['c2']} />)
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    await settled(client)
    expect(screen.queryByText(/c2/)).not.toBeInTheDocument()
  })

  it.each([
    { name: 'an empty list', role: 'SALES' as const, ids: [] },
    { name: 'a role without the flag permission', role: 'TECH' as const, ids: ['c1'] },
  ])('does not ask for $name', ({ role, ids }) => {
    session.role = role
    renderWithClient(<List ids={ids} />)
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
