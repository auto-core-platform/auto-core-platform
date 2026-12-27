import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { VehicleSale, VehicleSaleLine } from '@/api/vehicle-stock'
import { registerGermanUiForTests } from '@/test/german-ui'
import { NovaMissingHint } from './NovaUnknownHint'
import { saleRevenueTotal } from './vehicle-sale-lines'
import { VehicleSaleLines } from './VehicleSaleLines'
import deVehicles from '../../../../../locales/de/vehicles.json'
import deVehicleStock from '../../../../../locales/de/vehicleStock.json'

const { saveNova, confirmNova, calculate, state } = vi.hoisted(() => ({
  saveNova: vi.fn(),
  confirmNova: vi.fn(),
  calculate: vi.fn(),
  state: {
    nova: true,
    role: 'SALES' as 'SALES' | 'ACCOUNTING',
    paid: null as { paid_on: string; amount: string } | null,
    proposalError: null as Error | null,
    preview: null as Record<string, unknown> | null,
  },
}))

vi.mock('@/api/vehicle-stock', () => ({
  useChangeVehicleSaleLine: () => ({ mutateAsync: vi.fn() }),
  useCreateVehicleSaleInternalOrder: () => ({ mutateAsync: vi.fn() }),
  useVehicleSaleAccessories: () => ({ data: undefined }),
}))
vi.mock('@/api/vehicle-sale-nova', () => ({
  useSaveVehicleSaleNova: () => ({ mutateAsync: saveNova }),
  useConfirmVehicleSaleNova: () => ({ mutateAsync: confirmNova }),
  useVehicleSaleNovaProposal: () =>
    state.proposalError
      ? { data: undefined, error: state.proposalError }
      : {
          data: { net_price: '25000.00', tax_date: '2026-03-02', co2_g_km: 160, contract_date: null, paid: state.paid },
          error: null,
        },
}))
vi.mock('@/api/nova', async () => {
  const { useState } = await import('react')
  return {
    useNovaCalculate: () => {
      const [variables, setVariables] = useState<unknown>()
      return {
        mutate: (request: unknown) => {
          calculate(request)
          setVariables(request)
        },
        variables,
        data: variables ? (state.preview ?? undefined) : undefined,
        isPending: false,
      }
    },
  }
})
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ isPending: false }),
  selectEffectiveCapabilities: () => ({ nova: state.nova }),
}))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => accessForRole(state.role) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

registerGermanUiForTests()

const copy = deVehicleStock.sale.nova

const car: VehicleSaleLine = {
  id: 'car',
  line_type: 'VEHICLE',
  position: 0,
  description: '',
  quantity: '1',
  unit_price_gross: '30000',
  total_gross: '30000',
  discount_target_line_id: null,
}
const novaLine = (nova: Partial<NonNullable<VehicleSaleLine['nova']>>): VehicleSaleLine => ({
  ...car,
  id: 'nova',
  line_type: 'NOVA',
  description: 'NoVA',
  tax_rule: 'NOVA',
  unit_price_gross: '1450',
  total_gross: '1450',
  nova: {
    source: 'CALCULATOR',
    state: 'OK',
    rate: 13,
    co2: 160,
    malus: '1800.00',
    deduction: '350.00',
    source_text: null,
    net_base: '25000.00',
    tax_date: '2026-03-02',
    paid_reason: null,
    warnings: [],
    ...nova,
  },
})
const sale = (...lines: VehicleSaleLine[]) =>
  ({ id: 'sale-1', vehicle_id: 'vehicle-1', sale_price: '30000', total_gross: '31450', lines }) as unknown as VehicleSale

function show(value: VehicleSale, standard = true) {
  return render(
    <MemoryRouter>
      <VehicleSaleLines sale={value} saleId="sale-1" locked={false} standard={standard} beforeChange={async () => undefined} />
    </MemoryRouter>,
  )
}

const open = () => {
  fireEvent.click(screen.getByRole('button', { name: copy.add }))
  return screen.getByRole('dialog', { name: copy.title })
}
const take = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: copy.take })
const type = (dialog: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(dialog).getByLabelText(label), { target: { value } })

beforeEach(() => {
  Object.assign(state, { nova: true, role: 'SALES', paid: null, proposalError: null, preview: null })
  saveNova.mockReset().mockResolvedValue({})
  confirmNova.mockReset().mockResolvedValue({})
  calculate.mockReset()
})
afterEach(cleanup)

describe('NoVA position (AUT-4555)', () => {
  it('takes over the calculator with the proposed tax base', async () => {
    show(sale(car))
    const dialog = open()
    fireEvent.click(within(dialog).getByRole('button', { name: copy.calculate }))
    expect(calculate).toHaveBeenCalledWith({ vehicleId: 'vehicle-1', netPriceEuro: 25000, taxableEventDate: '2026-03-02' })
    await act(async () => fireEvent.click(take(dialog)))

    expect(saveNova).toHaveBeenCalledWith({ source: 'CALCULATOR', net_price: 25000, tax_date: '2026-03-02' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the calculated amount with its warnings and limits before it is taken over', () => {
    state.preview = {
      novaAmountEuro: 1450,
      warnings: ['wertentwicklung_not_applied'],
      hasScopeLimitations: true,
      hasUnverifiedRules: true,
    }
    show(sale(car))
    const dialog = open()
    fireEvent.click(within(dialog).getByRole('button', { name: copy.calculate }))
    expect(dialog.textContent).toContain('1.450,00')
    expect(dialog.textContent).toContain(copy.warnings.wertentwicklung_not_applied)
    expect(dialog.textContent).toContain(deVehicles.novaPreview.scopeLimited)
    expect(dialog.textContent).toContain(deVehicles.novaPreview.unverifiedRules)
  })

  it('keeps the stored warnings visible at the position', () => {
    show(sale(car, novaLine({ warnings: ['wertentwicklung_not_applied', 'eu_import_tariff_hint'] })))
    expect(screen.getByText(copy.warnings.wertentwicklung_not_applied)).toBeVisible()
    expect(screen.getByText(copy.warnings.eu_import_tariff_hint)).toBeVisible()
  })

  it('takes a typed amount of 0 only with its source', async () => {
    show(sale(car))
    const dialog = open()
    fireEvent.click(within(dialog).getByLabelText(copy.byHand))
    type(dialog, copy.amount, '0')
    expect(take(dialog)).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason').textContent).toBe(copy.missingAmount)

    type(dialog, copy.sourceText, ' Finanzamt ')
    await act(async () => fireEvent.click(take(dialog)))
    expect(saveNova).toHaveBeenCalledWith({ source: 'MANUAL', amount: 0, source_text: 'Finanzamt' })
  })

  it('warns about NoVA already paid and needs a reason', async () => {
    state.paid = { paid_on: '2026-01-15', amount: '1200.00' }
    show(sale(car))
    const dialog = open()
    expect(within(dialog).getByRole('alert').textContent).toContain('15.01.2026')
    expect(take(dialog)).toBeDisabled()

    type(dialog, copy.reason, 'Erneut fällig')
    await act(async () => fireEvent.click(take(dialog)))
    expect(saveNova).toHaveBeenCalledWith(expect.objectContaining({ paid_reason: 'Erneut fällig' }))
  })

  it('says so when the proposal cannot be read', () => {
    state.proposalError = new Error('Keine Verbindung')
    show(sale(car))
    const dialog = open()
    expect(within(dialog).getByRole('alert').textContent).toBe(copy.loadFailed)
    expect(within(dialog).queryByRole('button', { name: copy.take })).toBeNull()
  })

  it('shows how the amount was made, or only the source of a typed one', () => {
    show(sale(car, novaLine({})))
    expect(screen.getByRole('list').textContent).toContain('Satz 13 % · CO₂ 160 g/km')
    cleanup()
    show(sale(car, novaLine({ source: 'MANUAL', source_text: 'Finanzamt Linz' })))
    expect(screen.getByRole('list').textContent).toContain('Quelle: Finanzamt Linz')
    expect(screen.getByRole('list').textContent).not.toContain('CO₂')
    expect(screen.queryByRole('button', { name: copy.add })).toBeNull()
  })

  it('keeps the amount only on a click, or takes it over again', async () => {
    show(sale(car, novaLine({ state: 'CHECK' })))
    expect(screen.getByRole('status').textContent).toBe(copy.check)
    expect(confirmNova).not.toHaveBeenCalled()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: copy.keep })))
    expect(confirmNova).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: deVehicleStock.sale.lines.editAria.replace('{{name}}', 'NoVA') }))
    expect(screen.getByRole('dialog', { name: copy.title })).toBeInTheDocument()
  })

  it.each([
    ['outside Austria', { nova: false }, true],
    ['on a margin sale', {}, false],
    ['for a role without the sale right', { role: 'ACCOUNTING' as const }, true],
  ])('offers no NoVA %s', (_name, change, standard) => {
    Object.assign(state, change)
    show(sale(car, { ...car, id: 'extra', line_type: 'OTHER', description: 'Extra' }), standard)
    expect(screen.queryByRole('button', { name: copy.add })).toBeNull()
  })

  it('counts NoVA in the total the buyer pays, not in the sale price', () => {
    expect(saleRevenueTotal(sale(car, novaLine({})), 30000)).toBe(30000)
  })

  it('hints at a new car without a NoVA position, and only there', () => {
    const hint = (role: string, value: VehicleSale) => (
      <NovaMissingHint vehicle={{ inventory_role: role }} sale={value} isDraft />
    )
    const view = render(hint('NEW', sale(car)))
    expect(screen.getByRole('status').textContent).toBe(copy.missingHint)
    view.rerender(hint('NEW', sale(car, novaLine({}))))
    expect(screen.queryByRole('status')).toBeNull()
    view.rerender(hint('USED', sale(car)))
    expect(screen.queryByRole('status')).toBeNull()
  })
})
