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

function mockApi(preview: { workshopOrderId: string | null; orderInvoiced: boolean; [key: string]: unknown }) {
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
        tankLiters: 45,
        fuelPriceCentsPerLiter: 180,
        fuelFlatFeeCents: 1000,
        nonTaxableAccountSet: true,
        nonTaxableKinds: ['FINE', 'DAMAGE'],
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

describe('LoanerReturnDialog further charges (AUT-3993)', () => {
  beforeEach(() => vi.mocked(fetchWithAuth).mockReset())

  const fill = (id: string, value: string) =>
    fireEvent.change(document.getElementById(id) as HTMLInputElement, { target: { value } })
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))
  const sent = () => JSON.parse(String(callTo('/b1/return')?.[1]?.body))
  const order = { workshopOrderId: 'order-1', orderInvoiced: false }

  async function halfEmptyTank() {
    await screen.findByRole('button', { name: '+ Strafe' })
    fill('return-odometer', '15100')
    fireEvent.click(screen.getByRole('radio', { name: '½' }))
  }

  it('proposes the missing fuel with its calculation and sends it as its own line', async () => {
    mockApi(order)
    renderDialog()
    await halfEmptyTank()

    const row = screen.getByTestId('loaner-fuel-row')
    expect(row).toHaveTextContent('13,5 l × € 1,80 + € 10,00 Pauschale')
    expect(row).toHaveTextContent('€ 34,30')
    save()

    await waitFor(() => expect(callTo('/b1/return')).toBeDefined())
    expect(sent().charges).toEqual([{ kind: 'FUEL' }])
  })

  it('leaves the fuel line out when it is unticked', async () => {
    mockApi(order)
    renderDialog()
    await halfEmptyTank()

    fireEvent.click(screen.getByRole('checkbox', { name: /Kraftstoff/ }))
    save()

    await waitFor(() => expect(callTo('/b1/return')).toBeDefined())
    expect(sent().charges).toBeUndefined()
  })

  it.each([
    [{ tankLiters: null }, 'Kraftstoff: Tankgröße fehlt (Fahrzeug bearbeiten)'],
    [{ fuelPriceCentsPerLiter: null }, 'Kraftstoff: Literpreis fehlt (Einstellungen › Finanzen)'],
  ])('says what is missing for the fuel line with %o', async (missing, message) => {
    mockApi({ ...order, ...missing })
    renderDialog()
    await halfEmptyTank()

    expect(screen.getByTestId('loaner-fuel-missing')).toHaveTextContent(message)
    expect(screen.queryByTestId('loaner-fuel-row')).toBeNull()
  })

  it('requires the notice of a fine and keeps the handling fee as its own line', async () => {
    mockApi(order)
    renderDialog()
    await halfEmptyTank()
    fireEvent.click(screen.getByRole('checkbox', { name: /Kraftstoff/ }))
    fireEvent.click(screen.getByRole('button', { name: '+ Strafe' }))
    fireEvent.click(screen.getByRole('button', { name: '+ Bearbeitungsgebühr' }))
    fill('loaner-charge-1', '36')
    fill('loaner-charge-2', '12')
    save()
    expect(screen.getByText('Bescheid anhängen')).toBeInTheDocument()
    expect(callTo('/b1/return')).toBeUndefined()

    const notice = new File(['%PDF'], 'bescheid.pdf', { type: 'application/pdf' })
    fireEvent.change(document.getElementById('loaner-charge-notice-1') as HTMLInputElement, {
      target: { files: [notice] },
    })
    await waitFor(() => expect(screen.queryByText('Bescheid anhängen')).toBeNull())
    save()

    await waitFor(() => expect(callTo('/b1/return')).toBeDefined())
    expect(sent().charges).toEqual([
      expect.objectContaining({ kind: 'FINE', amountCents: 3600, attachmentName: 'bescheid.pdf' }),
      expect.objectContaining({ kind: 'FINE_HANDLING', amountCents: 1200 }),
    ])
  })

  it('says that the non-taxable account is missing', async () => {
    mockApi({ ...order, nonTaxableAccountSet: false })
    renderDialog()
    await halfEmptyTank()

    fireEvent.click(screen.getByRole('button', { name: '+ Schaden' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Konto für „nicht steuerbar“ fehlt')
  })
})
