import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import * as api from '@/api/vehicle-sale-trade-in-value'
import type { TradeInValueState } from '@/api/vehicle-sale-trade-in-value'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { TradeInValueCard } from './TradeInValueCard'

const role = vi.hoisted(() => ({ value: 'ADMIN' as 'ADMIN' | 'ACCOUNTING' }))

vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => accessForRole(role.value) }))
vi.mock('@/api/vehicle-sale-trade-in-value')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const tradeIn = {
  purchase_id: 'purchase-1',
  received: false,
  vehicle_label: '2019 VW Golf',
  value: '8000.00',
  agreed_mileage: 60000,
  agreed_condition: 'keine Schäden',
  valid_until: '2001-01-31',
  arrival_mileage: null,
  arrival_condition: null,
  mileage_difference: null,
  loan_split: { bank: 'Testbank', loan_amount: '3000.00', to_bank: '3000.00', remainder: '5000.00' },
}

const revaluation = {
  id: 'reval-1',
  kind: 'NEW_VALUE' as const,
  status: 'PROPOSED' as const,
  old_value: '8000.00',
  new_value: '6800.00',
  difference: '1200.00',
  reason: 'Hagelschaden',
  photo_count: 1,
  signed: false,
  invoiced: false,
  created_at: '2026-01-01T10:00:00.000Z',
  applied_at: null,
  loan_split: null,
}

const base: TradeInValueState = {
  sale_status: 'INVOICED',
  blocked_code: null,
  invoice_number: 'RE-2026-0001',
  open_amount: '17000.00',
  loan_amount_missing: false,
  trade_in: tradeIn,
  revaluations: [],
}

const mutations = { arrival: vi.fn(), propose: vi.fn(), sign: vi.fn(), takeOut: vi.fn() }
const beforeApply = vi.fn(async () => {})
const onApplied = vi.fn()

function show(state: Partial<TradeInValueState> = {}) {
  vi.mocked(api.useTradeInValueState).mockReturnValue({
    data: { ...base, ...state },
    isError: false,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof api.useTradeInValueState>)
  render(
    <>
      <TradeInValueCard saleId="sale-1" beforeApply={beforeApply} onApplied={onApplied} />
      <EntityActionConfirmHost />
    </>,
  )
}

const mutation = (mutateAsync: ReturnType<typeof vi.fn>) => ({ mutateAsync, isPending: false }) as never

beforeEach(() => {
  role.value = 'ADMIN'
  vi.clearAllMocks()
  for (const fn of Object.values(mutations)) fn.mockResolvedValue(undefined)
  vi.mocked(api.useSaveTradeInArrival).mockReturnValue(mutation(mutations.arrival))
  vi.mocked(api.useProposeTradeInValue).mockReturnValue(mutation(mutations.propose))
  vi.mocked(api.useSignTradeInValue).mockReturnValue(mutation(mutations.sign))
  vi.mocked(api.useTakeOutTradeIn).mockReturnValue(mutation(mutations.takeOut))
  vi.mocked(api.downloadTradeInStatement).mockResolvedValue(undefined)
})
afterEach(cleanup)

const button = (name: RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement

describe('TradeInValueCard', () => {
  it('WHEN the car arrives with 72,000 km against 60,000 THEN the difference is shown and saved', async () => {
    show()
    expect(button(/Ankunftswerte speichern/).disabled).toBe(true)
    expect(screen.getByText('Kilometerstand bei Ankunft eingeben.')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Kilometerstand bei Ankunft (km)'), { target: { value: '72000' } })

    expect(screen.getByTestId('trade-in-mileage-hint').textContent).toBe('+12.000 km gegenüber dem Vertrag (60.000 km)')
    fireEvent.click(button(/Ankunftswerte speichern/))
    await waitFor(() => expect(mutations.arrival).toHaveBeenCalledWith({ mileage: 72000, condition: '' }))
  })

  it('WHEN the contract facts are shown THEN an expired valuation and the loan split are named', () => {
    show()
    expect(screen.getByText('Die Bewertung ist abgelaufen.')).toBeTruthy()
    expect(screen.getByTestId('trade-in-loan-split').textContent).toContain('Testbank')
  })

  it('WHEN amount or reason are missing THEN no new value can be proposed; with both it is sent', async () => {
    show()
    const value = screen.getByLabelText('Neuer Wert (EUR)')
    fireEvent.change(value, { target: { value: '9000' } })
    expect(button(/Neuen Wert vorschlagen/).disabled).toBe(true)
    expect(screen.getByText(/Wert unter .* eingeben\./)).toBeTruthy()

    fireEvent.change(value, { target: { value: '6800' } })
    const form = screen.getByRole('region', { name: 'Neuer Wert vereinbart' })
    expect(within(form).getByText('Grund eingeben.')).toBeTruthy()
    fireEvent.change(within(form).getByLabelText('Grund'), { target: { value: ' Hagelschaden ' } })
    fireEvent.click(button(/Neuen Wert vorschlagen/))

    await waitFor(() =>
      expect(mutations.propose).toHaveBeenCalledWith({ newValue: '6800', reason: 'Hagelschaden', photos: [] }),
    )
  })

  it('WHEN a value has no signature THEN it is only a proposal and nothing can be applied', () => {
    show({ revaluations: [revaluation] })
    const pending = screen.getByTestId('trade-in-pending-proposal')
    expect(within(pending).getByText('Nur ein Vorschlag, noch nicht unterschrieben')).toBeTruthy()
    expect(button(/Unterschreiben und übernehmen/).disabled).toBe(true)
    expect(screen.getByText('Kunde muss unterschreiben.')).toBeTruthy()
    expect(screen.queryByTestId('trade-in-open-amount')).toBeNull()
  })

  it('WHEN a signed PDF is uploaded THEN the proposal is applied and the sale reloaded', async () => {
    show({ revaluations: [revaluation] })
    const file = new File(['%PDF'], 'signed.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('Unterschrift als PDF/PNG hochladen', { selector: 'input' }), {
      target: { files: [file] },
    })

    await waitFor(() => expect(onApplied).toHaveBeenCalled())
    expect(beforeApply).toHaveBeenCalled()
    expect(mutations.sign).toHaveBeenCalledWith({ revaluationId: 'reval-1', signature: file })
  })

  it('WHEN a value was agreed after the invoice THEN the open amount and the statement are offered', () => {
    show({
      open_amount: '18200.00',
      revaluations: [
        { ...revaluation, status: 'APPLIED', signed: true, invoiced: true, applied_at: '2026-01-02T10:00:00.000Z' },
      ],
    })
    expect(screen.getByTestId('trade-in-open-amount').textContent).toContain('RE-2026-0001')
    expect(screen.getByTestId('trade-in-open-amount').textContent).toContain('18.200,00')
    fireEvent.click(button(/Aufstellung offener Betrag/))
    expect(api.downloadTradeInStatement).toHaveBeenCalledWith('sale-1', 'aufstellung-RE_2026_0001')
  })

  it('WHEN the loan amount is missing THEN no open amount and no statement are offered (AUT-4791)', () => {
    show({
      open_amount: null,
      loan_amount_missing: true,
      revaluations: [
        { ...revaluation, status: 'APPLIED', signed: true, invoiced: true, applied_at: '2026-01-02T10:00:00.000Z' },
      ],
    })
    expect(screen.getByText('Noch nicht bekannt: Kreditbetrag der Inzahlungnahme fehlt')).toBeTruthy()
    expect(screen.queryByTestId('trade-in-open-amount')).toBeNull()
    expect(screen.queryByRole('button', { name: /Aufstellung offener Betrag/ })).toBeNull()
  })

  it('WHEN a value was agreed before the invoice THEN no statement is offered once it is issued', () => {
    show({
      revaluations: [{ ...revaluation, status: 'APPLIED', signed: true, applied_at: '2026-01-02T10:00:00.000Z' }],
    })
    expect(screen.queryByTestId('trade-in-open-amount')).toBeNull()
    expect(screen.queryByRole('button', { name: /Aufstellung offener Betrag/ })).toBeNull()
  })

  it('WHEN there is no agreement THEN the trade-in is taken out after a confirmation', async () => {
    show()
    const section = screen.getByRole('region', { name: 'Keine Einigung' })
    expect((within(section).getByRole('button') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(within(section).getByLabelText('Grund'), { target: { value: 'keine Einigung' } })
    fireEvent.click(within(section).getByRole('button'))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /herausnehmen/ }))

    await waitFor(() => expect(mutations.takeOut).toHaveBeenCalledWith('keine Einigung'))
  })

  it('WHEN the sale is a draft THEN taking out stays with the trade-in form', () => {
    show({ sale_status: 'DRAFT', invoice_number: null, open_amount: null })
    expect(screen.queryByRole('region', { name: 'Keine Einigung' })).toBeNull()
  })

  it('WHEN the traded-in car is already sold THEN the way by hand is named and nothing can be changed', () => {
    show({ blocked_code: 'VEHICLE_TRADE_IN_CAR_SOLD' })
    expect(screen.getByTestId('trade-in-value-blocked').textContent).toContain('Differenz von Hand verrechnen')
    expect(screen.queryByRole('region', { name: 'Neuer Wert vereinbart' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Keine Einigung' })).toBeNull()
  })

  it('says to credit and take back once the invoiced VAT holds the value', () => {
    show({ blocked_code: 'VEHICLE_TRADE_IN_VALUE_IN_MARGIN_VAT' })
    expect(screen.getByTestId('trade-in-value-blocked').textContent).toContain('Rechnung gutschreiben')
  })

  it('WHEN the member may only read THEN no control changes anything', () => {
    role.value = 'ACCOUNTING'
    show({ revaluations: [revaluation] })
    expect(screen.queryByRole('button', { name: /speichern|vorschlagen|übernehmen|herausnehmen/i })).toBeNull()
  })

  it('WHEN a sale never had a trade-in THEN nothing is shown', () => {
    show({ trade_in: null, revaluations: [] })
    expect(screen.queryByTestId('trade-in-value')).toBeNull()
  })
})
