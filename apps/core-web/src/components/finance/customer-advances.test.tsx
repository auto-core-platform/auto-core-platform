import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import deFinance from '../../../../../locales/de/finance.json'
import { InvoiceAdvanceOffset } from './invoice-advance-offset'
import { OpenCustomerAdvances } from './open-customer-advances'

const session = vi.hoisted(() => ({ role: 'ACCOUNTING' as FixtureRole }))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(session.role) }))
vi.mock('@/auth/use-scope-context-digest', () => ({
  useScopeContextDigest: () => 'tenant-a',
  useScopeContextReady: () => true,
  useScopeContextQuarantined: () => false,
}))

const t = deFinance.receivables.advances

const advance = (over: Record<string, unknown> = {}) => ({
  id: 'a-1', customerId: 'c-1', customerName: 'Johanna Huber', remainingAmount: '250.00', receivedOn: '2026-03-02',
  referenceText: 'Spende', ageDays: 3, due: false, ...over,
})

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function show(node: ReactNode) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        {node}
        <EntityActionConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const posted = () => vi.mocked(fetchWithAuth).mock.calls.find(([, init]) => init?.method === 'POST')

beforeEach(() => {
  session.role = 'ACCOUNTING'
  vi.mocked(fetchWithAuth).mockReset()
})
afterEach(cleanup)

describe('OpenCustomerAdvances (AUT-2925)', () => {
  it('flags old credit as a task and pays it back with a bank reference', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) =>
      init?.method === 'POST' ? new Response(null, { status: 204 }) : json({ items: [advance({ due: true, ageDays: 45 })] }),
    )
    show(<OpenCustomerAdvances />)

    expect(await screen.findByText(t.due)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Johanna Huber' })).toHaveAttribute('href', '/customers/c-1')
    fireEvent.click(screen.getByRole('button', { name: t.payBack }))
    fireEvent.change(screen.getByLabelText(t.reference), { target: { value: 'RF-1' } })
    fireEvent.click(screen.getByRole('button', { name: t.payBack, hidden: false }))

    await waitFor(() => expect(posted()).toBeDefined())
    expect(posted()?.[0]).toBe('/api/finance/receivables/advances/a-1/pay-back')
    expect(JSON.parse(String(posted()?.[1]?.body))).toEqual({ reference: 'RF-1' })
  })

  it('says when there is none', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(json({ items: [] }))
    show(<OpenCustomerAdvances />)
    expect(await screen.findByText(t.empty)).toBeInTheDocument()
  })

  it('says when the credit cannot be loaded', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(json({}, 403))
    show(<OpenCustomerAdvances />)
    expect(await screen.findByRole('alert')).toHaveTextContent(t.failed)
  })
})

describe('InvoiceAdvanceOffset (AUT-2925)', () => {
  const candidate = { id: 'a-1', receivedOn: '2026-03-02', referenceText: null, remainingAmount: '250.00', suggestedAmount: '120.00' }

  it('offsets the suggested amount after a confirmation', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) =>
      init?.method === 'POST' ? json({}) : json({ items: [candidate] }),
    )
    show(<InvoiceAdvanceOffset invoiceId="inv-1" invoiceStatus="ISSUED" />)

    fireEvent.click(await screen.findByRole('button', { name: /120,00.*verrechnen/ }))
    fireEvent.click(screen.getByRole('button', { name: t.offset }))

    await waitFor(() => expect(posted()).toBeDefined())
    expect(posted()?.[0]).toBe('/api/invoices/inv-1/customer-advances/a-1/offset')
    expect(JSON.parse(String(posted()?.[1]?.body))).toMatchObject({ amount: '120.00' })
  })

  // Sales-order invoices are booked as FINALIZED and can be settled like issued ones.
  it('offers the credit on a finalized invoice', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(json({ items: [candidate] }))
    show(<InvoiceAdvanceOffset invoiceId="inv-1" invoiceStatus="FINALIZED" />)
    expect(await screen.findByRole('button', { name: /120,00.*verrechnen/ })).toBeInTheDocument()
  })

  it.each([
    ['TECH', 'ISSUED'],
    ['ACCOUNTING', 'PAID'],
  ] as const)('asks for nothing as %s on a %s invoice', (role, status) => {
    session.role = role
    show(<InvoiceAdvanceOffset invoiceId="inv-1" invoiceStatus={status} />)
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
