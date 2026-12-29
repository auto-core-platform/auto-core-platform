import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { fromLoanerTimeInput, loanerTimeIssue, loanerTimeNeedsReason, toLoanerTimeInput } from './loaner-actual-time'
import { LoanerHandOverDialog } from './LoanerHandOverDialog'
import { LoanerReturnCorrectionDialog } from './LoanerReturnCorrectionDialog'
import { LoanerReturnDialog } from './LoanerReturnDialog'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => accessForRole('ADMIN') }))

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Math.floor((Date.now() - ms) / 60_000) * 60_000).toISOString()
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })

const lastReturn = {
  id: 'b1',
  loanerVehicleId: 'lv1',
  customerId: 'c1',
  plannedFrom: ago(96 * HOUR),
  handedOverAt: ago(96 * HOUR),
  returnedAt: ago(HOUR),
  odometerOut: 15000,
  odometerIn: 15100,
  fuelIn: 80,
}

function mockApi(feeCorrection?: object) {
  vi.mocked(fetchWithAuth).mockImplementation(async (input) => {
    const url = String(input)
    if (url.includes('/return-cost-preview')) {
      const days = url.includes('returnedAt=') ? 1 : 3
      return json({
        dailyRateCents: 3900,
        plannedDays: 1,
        actualDays: days,
        lateDays: days - 1,
        suggestedCents: days * 3900,
        fuelOut: 80,
        customerId: 'c1',
        workshopOrderId: null,
        orderInvoiced: false,
        splitInvoicingEnabled: false,
      })
    }
    if (url.includes('/last-return')) return json({ booking: lastReturn })
    if (url.endsWith('/return-correction')) return json({ ...lastReturn, feeCorrection })
    if (url.endsWith('/return')) return json({ id: 'b1', loanerVehicleId: 'lv1' })
    return json({ data: [] })
  })
}

const callTo = (part: string) => vi.mocked(fetchWithAuth).mock.calls.find(([url]) => String(url).split('?')[0].endsWith(part))
const sent = (part: string) => JSON.parse(String(callTo(part)?.[1]?.body))
const field = (id: string) => document.getElementById(id) as HTMLInputElement
const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

function renderIn(ui: React.ReactNode) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

async function chooseReason(option: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Grund *' }), { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name: option }))
}

beforeEach(() => vi.mocked(fetchWithAuth).mockReset())

describe('loaner actual time (AUT-4628)', () => {
  it('reads and writes the field in the workshop time zone', () => {
    expect(toLoanerTimeInput('2026-10-09T16:00:00.000Z')).toBe('2026-10-09T18:00')
    expect(fromLoanerTimeInput('2026-10-09T18:00')).toBe('2026-10-09T16:00:00.000Z')
    expect(fromLoanerTimeInput('')).toBeNull()
  })

  it('names a future time and one before the hand-over, and wants a reason beyond 15 minutes', () => {
    const now = Date.parse('2026-10-12T06:00:00.000Z')
    expect(loanerTimeIssue('2026-10-12T06:01:00.000Z', now)).toBe('future')
    expect(loanerTimeIssue('2026-10-09T07:59:00.000Z', now, '2026-10-09T08:00:30.000Z')).toBe('beforeHandover')
    expect(loanerTimeIssue('2026-10-09T08:00:00.000Z', now, '2026-10-09T08:00:30.000Z')).toBeNull()
    expect(loanerTimeNeedsReason('2026-10-12T05:45:00.000Z', now)).toBe(false)
    expect(loanerTimeNeedsReason('2026-10-12T05:44:00.000Z', now)).toBe(true)
  })
})

describe('LoanerReturnDialog return time (AUT-4628)', () => {
  const booking = { id: 'b1', loanerVehicleId: 'lv1', odometerOut: 15000, fuelOut: 80, handedOverAt: ago(96 * HOUR) }
  const open = async () => {
    mockApi()
    renderIn(<LoanerReturnDialog booking={booking} onClose={vi.fn()} />)
    await screen.findByTestId('loaner-cost-breakdown')
    type('return-odometer', '15100')
  }

  it('sends no time when none was entered', async () => {
    await open()
    click('Rückgabe speichern')
    await waitFor(() => expect(callTo('/b1/return')).toBeDefined())
    expect(sent('/b1/return')).not.toHaveProperty('returnedAt')
    expect(sent('/b1/return')).not.toHaveProperty('timeReason')
  })

  it('prices an earlier return, asks for the reason and sends both', async () => {
    await open()
    const friday = ago(48 * HOUR)
    type('return-time', toLoanerTimeInput(friday))
    await waitFor(() => expect(field('return-cost-amount').value).toBe('39,00'))

    click('Rückgabe speichern')
    expect(screen.getByText('Grund wählen', { selector: '[role="alert"]' })).toBeInTheDocument()
    expect(callTo('/b1/return')).toBeUndefined()

    await chooseReason('Schlüsselbox')
    click('Rückgabe speichern')
    await waitFor(() => expect(callTo('/b1/return')).toBeDefined())
    expect(sent('/b1/return')).toMatchObject({ returnedAt: friday, timeReason: 'KEY_BOX' })
  })

  it('asks for the reason when the 15 minutes pass while the form is open', async () => {
    await open()
    const entered = ago(10 * 60_000)
    type('return-time', toLoanerTimeInput(entered))
    await waitFor(() => expect(field('return-cost-amount').value).toBe('39,00'))
    expect(screen.queryByRole('combobox', { name: 'Grund *' })).toBeNull()

    const later = Date.now() + 6 * 60_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
    click('Rückgabe speichern')
    expect(screen.getByText('Grund wählen', { selector: '[role="alert"]' })).toBeInTheDocument()
    expect(callTo('/b1/return')).toBeUndefined()

    await chooseReason('Schlüsselbox')
    click('Rückgabe speichern')
    await waitFor(() => expect(callTo('/b1/return')).toBeDefined())
    expect(sent('/b1/return')).toMatchObject({ returnedAt: entered, timeReason: 'KEY_BOX' })
    clock.mockRestore()
  })

  it.each([
    ['a time in the future', () => ago(-2 * HOUR), 'Liegt in der Zukunft'],
    ['a time before the hand-over', () => ago(120 * HOUR), 'Liegt vor der Übergabe'],
  ])('refuses %s', async (_name, time, message) => {
    await open()
    type('return-time', toLoanerTimeInput(time()))
    click('Rückgabe speichern')
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(callTo('/b1/return')).toBeUndefined()
  })
})

describe('LoanerHandOverDialog hand-over time (AUT-4628)', () => {
  const booking = { id: 'b1', loanerVehicleId: 'lv1', plannedFrom: ago(48 * HOUR), plannedTo: ago(-24 * HOUR) }

  it('sends the earlier time with its reason', async () => {
    mockApi()
    renderIn(<LoanerHandOverDialog booking={booking} onClose={vi.fn()} />)
    const earlier = ago(24 * HOUR)
    type('handover-time', toLoanerTimeInput(earlier))
    type('handover-odometer', '12000')
    fireEvent.click(screen.getAllByRole('radio')[0])
    fireEvent.click(screen.getByRole('checkbox', { name: 'Führerschein geprüft' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ohne Ablaufdatum' }))
    await chooseReason('Vergessen')
    click('Übergabe speichern')
    await waitFor(() => expect(callTo('/b1/hand-over')).toBeDefined())
    expect(sent('/b1/hand-over')).toMatchObject({ handedOverAt: earlier, timeReason: 'FORGOTTEN' })
  })
})

describe('LoanerReturnCorrectionDialog times (AUT-4628)', () => {
  async function correct(feeCorrection: object, onClose = vi.fn()) {
    mockApi(feeCorrection)
    renderIn(<LoanerReturnCorrectionDialog vehicleId='lv1' onClose={onClose} />)
    await screen.findByTestId('loaner-correction-booking')
    const friday = ago(72 * HOUR)
    type('correction-returned', toLoanerTimeInput(friday))
    type('correction-reason', 'Schlüsselbox')
    click('Korrektur speichern')
    await waitFor(() => expect(callTo('/b1/return-correction')).toBeDefined())
    expect(sent('/b1/return-correction')).toMatchObject({ returnedAt: friday })
    expect(sent('/b1/return-correction')).not.toHaveProperty('handedOverAt')
    return onClose
  }

  it('shows the difference of a billed loan and stays open', async () => {
    const onClose = await correct({ outcome: 'BILLED', oldDays: 3, newDays: 1, oldCents: 11700, newCents: 3900 })
    const notice = await screen.findByTestId('loaner-fee-difference')
    expect(notice).toHaveTextContent('Verrechnet: Rechnung bleibt unverändert')
    expect(notice.textContent).toMatch(/Differenz: -.*78,00/)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('names only the days when there is no price to compare', async () => {
    await correct({ outcome: 'MANUAL', oldDays: 3, newDays: 1, oldCents: 10000, newCents: null })
    const notice = await screen.findByTestId('loaner-fee-difference')
    expect(notice).toHaveTextContent('Betrag von Hand: bleibt unverändert')
    expect(notice).toHaveTextContent('Tage 3 → 1')
    expect(notice.textContent).not.toMatch(/Differenz|€/)
  })

  it('closes after an open cost was recalculated', async () => {
    const onClose = await correct({ outcome: 'UPDATED', oldDays: 3, newDays: 1, oldCents: 11700, newCents: 3900 })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(screen.queryByTestId('loaner-fee-difference')).toBeNull()
  })
})
