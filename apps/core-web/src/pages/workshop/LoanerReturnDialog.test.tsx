import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { LoanerReturnDialog } from './LoanerReturnDialog'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => accessForRole('ADMIN') }))

const NO_ORDER_HINT = 'Kein Auftrag: Betrag kommt auf „Noch zu verrechnen“.'
const INVOICED_HINT = 'Auftrag verrechnet: Betrag kommt auf „Noch zu verrechnen“.'
const booking = { id: 'b1', loanerVehicleId: 'lv1', odometerOut: 15000, fuelOut: 80 }

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })

function mockApi(preview: { workshopOrderId: string | null; orderInvoiced: boolean; dailyRateCents?: number }) {
  vi.mocked(fetchWithAuth).mockImplementation(async (input) => {
    const url = String(input)
    if (url.includes('/return-cost-preview')) {
      return json({
        dailyRateCents: 3900,
        plannedDays: 2,
        actualDays: 2,
        lateDays: 0,
        suggestedCents: 7800,
        fuelOut: 80,
        customerId: 'cust-1',
        splitInvoicingEnabled: false,
        ...preview,
      })
    }
    if (url.includes('/workshop/orders')) {
      return json({ data: [{ id: 'order-done', order_number: 'WO-7002', status: 'COMPLETED' }], total: 1 })
    }
    if (url.endsWith('/return')) return json({ id: 'b1', loanerVehicleId: 'lv1', feeOutcome: 'ATTACHED' })
    return json({ data: [] })
  })
}

const callTo = (part: string) => vi.mocked(fetchWithAuth).mock.calls.find(([url]) => String(url).split('?')[0].endsWith(part))

function renderDialog() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <LoanerReturnDialog booking={booking} onClose={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('LoanerReturnDialog billing choice (AUT-3985)', () => {
  beforeEach(() => vi.mocked(fetchWithAuth).mockReset())

  it('AUT-3994: shows a free loan as free', async () => {
    mockApi({ workshopOrderId: null, orderInvoiced: false, dailyRateCents: 0 })
    renderDialog()
    expect(await screen.findByTestId('loaner-cost-breakdown')).toHaveTextContent('kostenlos')
  })

  it('offers a completed order, drops the hint once it is chosen and sends it', async () => {
    mockApi({ workshopOrderId: null, orderInvoiced: false })
    renderDialog()
    expect(await screen.findByText(NO_ORDER_HINT)).toBeInTheDocument()
    await waitFor(() => expect(callTo('/workshop/orders')).toBeDefined())
    const query = new URL(String(callTo('/workshop/orders')?.[0]), 'http://localhost').searchParams
    expect(query.get('customerId')).toBe('cust-1')
    expect(query.get('statuses')).toBe('SCHEDULED,INTAKE,IN_PROGRESS,COMPLETED')

    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Auftrag verknüpfen' }), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'WO-7002' }))
    expect(screen.queryByText(NO_ORDER_HINT)).toBeNull()

    fireEvent.change(document.getElementById('return-odometer') as HTMLInputElement, { target: { value: '15100' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))
    await waitFor(() => expect(callTo('/b1/return')).toBeDefined())
    expect(JSON.parse(String(callTo('/b1/return')?.[1]?.body))).toMatchObject({ workshopOrderId: 'order-done' })
  })

  it.each([
    ['no order', { workshopOrderId: null, orderInvoiced: false }, NO_ORDER_HINT],
    ['an invoiced order', { workshopOrderId: 'order-old', orderInvoiced: true }, INVOICED_HINT],
  ])('with %s shows the hint only while no own invoice is asked for', async (_case, preview, hint) => {
    mockApi(preview)
    renderDialog()
    const ownInvoice = await screen.findByRole('checkbox', { name: 'Eigene Rechnung anlegen' })
    expect(screen.getByText(hint)).toBeInTheDocument()

    fireEvent.click(ownInvoice)
    expect(screen.queryByText(hint)).toBeNull()

    fireEvent.click(ownInvoice)
    expect(screen.getByText(hint)).toBeInTheDocument()
  })

  it('asks before discarding once an own invoice is ticked (AUT-3980)', async () => {
    mockApi({ workshopOrderId: null, orderInvoiced: false })
    renderDialog()
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Eigene Rechnung anlegen' }))

    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))

    expect(screen.getByRole('alertdialog', { name: 'Eingaben verwerfen?' })).toBeInTheDocument()
  })
})
