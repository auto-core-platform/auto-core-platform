import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { LoanerAddChargesDialog } from './LoanerAddChargesDialog'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })

const loan = {
  id: 'b1',
  loanerVehicleId: 'lv1',
  status: 'RETURNED',
  returnedAt: '2026-10-12T09:00:00.000Z',
  customer: { id: 'c1', firstName: 'Eva', lastName: 'Muster' },
}

function mockApi(loans: unknown[]) {
  vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.includes('/return-cost-preview')) return json({ nonTaxableAccountSet: true, nonTaxableKinds: ['FINE'] })
    if (url.endsWith('/charges') && init?.method === 'POST') return json({ onOrder: 1, open: 0 })
    if (url.endsWith('/charges')) {
      return json({ data: [{ id: 'ch1', kind: 'TOLL', description: 'Maut', amountCents: 900, taxRate: 20, state: 'OPEN' }] })
    }
    return json({ data: loans })
  })
}

const posted = () => vi.mocked(fetchWithAuth).mock.calls.find(([, init]) => init?.method === 'POST')

function renderDialog() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <LoanerAddChargesDialog vehicleId='lv1' onClose={vi.fn()} />
    </QueryClientProvider>,
  )
}

describe('LoanerAddChargesDialog (AUT-3993)', () => {
  beforeEach(() => vi.mocked(fetchWithAuth).mockReset())

  it('adds a toll that arrives after the return to the returned loan', async () => {
    mockApi([loan])
    renderDialog()
    expect(await screen.findByTestId('loaner-existing-charges')).toHaveTextContent('Maut · offen')
    expect(screen.getByRole('button', { name: 'Kosten speichern' })).toBeDisabled()
    expect(screen.getByText('Zuerst eine Kostenzeile ergänzen')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '+ Maut' }))
    fireEvent.change(document.getElementById('loaner-charge-1') as HTMLInputElement, { target: { value: '9,50' } })
    fireEvent.click(screen.getByRole('button', { name: 'Kosten speichern' }))

    await waitFor(() => expect(posted()).toBeDefined())
    expect(String(posted()?.[0])).toContain('/loaner-bookings/b1/charges')
    expect(JSON.parse(String(posted()?.[1]?.body))).toEqual({ charges: [{ kind: 'TOLL', amountCents: 950 }] })
  })

  it('says so when the vehicle has no returned loan', async () => {
    mockApi([])
    renderDialog()
    expect(await screen.findByText(/Keine|keine/)).toBeInTheDocument()
  })
})
