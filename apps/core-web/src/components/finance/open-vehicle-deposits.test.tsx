import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import deFinance from '../../../../../locales/de/finance.json'
import { OpenVehicleDeposits } from './open-vehicle-deposits'

const session = vi.hoisted(() => ({ role: 'ACCOUNTING' as FixtureRole }))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(session.role) }))
vi.mock('@/auth/use-scope-context-digest', () => ({
  useScopeContextDigest: () => 'tenant-a',
  useScopeContextReady: () => true,
  useScopeContextQuarantined: () => false,
}))

const t = deFinance.receivables.deposits

const deposit = (over: Record<string, unknown> = {}) => ({
  id: 'd-1', vehicleId: 'veh-1', vehicleLabel: '2022 Volvo V60', customerId: 'c-1', customerName: 'Susi Sorglos',
  amount: '300.00', method: 'BANK_TRANSFER', receivedOn: '2026-12-01', receivedByName: 'Anna Huber', status: 'HELD', ...over,
})

function renderCard(response: Response) {
  vi.mocked(fetchWithAuth).mockResolvedValue(response)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <OpenVehicleDeposits />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const listed = (items: unknown[]) => new Response(JSON.stringify({ items }))

beforeEach(() => {
  session.role = 'ACCOUNTING'
  vi.mocked(fetchWithAuth).mockReset()
})
afterEach(cleanup)

describe('OpenVehicleDeposits (AUT-4444)', () => {
  it('lists reserved and kept deposits with count and total', async () => {
    renderCard(listed([deposit(), deposit({ id: 'd-2', amount: '1000.00', method: null, status: 'CUSTOMER_CREDIT' })]))
    expect(await screen.findByText(t.title)).toBeInTheDocument()
    expect(screen.getByText(/2 · .*1\.300,00/)).toBeInTheDocument()
    expect(screen.getByText(t.held)).toBeInTheDocument()
    expect(screen.getByText(t.credit)).toBeInTheDocument()
    expect(screen.getByText(new RegExp(t.methods.BANK_TRANSFER))).toBeInTheDocument()
    expect(screen.getByText(new RegExp(t.noMethod))).toBeInTheDocument()
    expect(vi.mocked(fetchWithAuth).mock.calls[0]?.[0]).toBe('/api/finance/receivables/deposits')
  })

  it('says when there is no open deposit', async () => {
    renderCard(listed([]))
    expect(await screen.findByText(t.empty)).toBeInTheDocument()
  })

  it('says when the deposits could not be loaded', async () => {
    renderCard(new Response('{}', { status: 500 }))
    expect(await screen.findByRole('alert')).toHaveTextContent(t.failed)
  })

  it('links the vehicle for a role that may open the stock', async () => {
    session.role = 'OWNER'
    renderCard(listed([deposit()]))
    expect(await screen.findByRole('link', { hidden: true, name: '2022 Volvo V60' })).toHaveAttribute('href', '/vehicle-stock/veh-1')
  })

  it('names the vehicle without a link for a role that may not open the stock', async () => {
    session.role = 'TECH'
    renderCard(listed([deposit()]))
    expect(await screen.findByText('2022 Volvo V60')).toBeInTheDocument()
    expect(screen.queryByRole('link', { hidden: true })).not.toBeInTheDocument()
  })
})
