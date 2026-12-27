import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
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

/** What Cmd+K offers while the card is mounted. */
function Palette() {
  return (
    <ul aria-label="palette">
      {useMountedPageActions().flatMap((action) =>
        (action.children ?? []).map((child) => (
          <li key={child.id}>
            <button type="button" onClick={child.onSelect}>{`${action.label}: ${child.label}`}</button>
          </li>
        )),
      )}
    </ul>
  )
}

function renderCard(response?: Response) {
  if (response) vi.mocked(fetchWithAuth).mockResolvedValue(response)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <OpenVehicleDeposits />
        <EntityActionConfirmHost />
        <Palette />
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

  it('pays a kept credit back after asking, and reads the list anew', async () => {
    vi.mocked(fetchWithAuth)
      .mockResolvedValueOnce(listed([deposit({ status: 'CUSTOMER_CREDIT' })]))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockImplementation(async () => listed([]))
    renderCard()

    fireEvent.click(await screen.findByRole('button', { hidden: true, name: t.payBack }))
    expect(await screen.findByText(t.payBackTitle)).toBeInTheDocument()
    const confirm = screen.getByRole('button', { name: t.payBack })
    expect(confirm).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(t.payBackBlocked)
    fireEvent.click(screen.getByRole('radio', { name: t.payBackMethods.CASH }))
    fireEvent.click(confirm)

    expect(await screen.findByText(t.empty)).toBeInTheDocument()
    expect(vi.mocked(fetchWithAuth).mock.calls[1]).toEqual([
      '/api/finance/receivables/deposits/d-1/pay-back',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'CASH' }) },
    ])
  })

  it('marks a deposit that is in no register (AUT-4688)', async () => {
    renderCard(listed([deposit({ method: 'CASH', outsideRegister: true }), deposit({ id: 'd-2', outsideRegister: false })]))
    expect(await screen.findByText(t.title)).toBeInTheDocument()
    expect(screen.getAllByText(t.outsideRegister)).toHaveLength(1)
  })

  it('offers paying back only for a kept credit', async () => {
    renderCard(listed([deposit()]))
    expect(await screen.findByText(t.title)).toBeInTheDocument()
    expect(screen.queryByRole('button', { hidden: true, name: t.payBack })).not.toBeInTheDocument()
  })

  it('offers each kept credit in Cmd+K, with the same confirmation', async () => {
    renderCard(listed([deposit({ status: 'CUSTOMER_CREDIT' }), deposit({ id: 'd-2', customerName: 'Max Muster' })]))
    const entry = await screen.findByRole('button', { name: new RegExp(`^${t.payBackPalette}: Susi Sorglos`) })
    expect(screen.queryByRole('button', { name: new RegExp('Max Muster') })).not.toBeInTheDocument()

    fireEvent.click(entry)
    expect(await screen.findByText(t.payBackTitle)).toBeInTheDocument()
    // The confirm host keeps its request across mounts, so close it.
    fireEvent.click(screen.getByRole('button', { name: t.cancel }))
  })

  it('offers nothing in Cmd+K without the permission to record transfers', async () => {
    session.role = 'SALES'
    renderCard(listed([deposit({ status: 'CUSTOMER_CREDIT' })]))
    expect(await screen.findByText(t.title)).toBeInTheDocument()
    expect(screen.queryByRole('button', { hidden: true, name: new RegExp(t.payBack) })).not.toBeInTheDocument()
  })
})
