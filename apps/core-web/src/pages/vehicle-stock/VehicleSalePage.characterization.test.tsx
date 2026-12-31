// The tax case card has its own test (components/tax-case).
vi.mock('@/api/vehicle-sale-nova', () => ({
  useSaveVehicleSaleNova: () => ({ mutateAsync: vi.fn() }),
  useConfirmVehicleSaleNova: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/components/tax-case/TaxCaseCard', () => ({ TaxCaseCard: () => null }))
vi.mock('@/components/tasks/RecordTasksCard', () => ({ RecordTasksCard: () => null }))
vi.mock('@/components/down-payments/DownPaymentsCard', () => ({ DownPaymentsCard: () => null }))
vi.mock('@/api/down-payments', () => ({ useDownPayments: () => ({ data: [], refetch: vi.fn() }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', async (original) => ({
  ...await original<typeof import('@/api/auth-session')>(),
  useAuthSession: () => ({ data: { userId: 'user-1', effectiveCapabilities: { nova: true, pickerl57a: true, kaufvertragAt: true, willhabenExport: true } } }),
}))
import { contractFacts, EMPTY_CONTRACT_VALUES } from './vehicle-sale-contract-form'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { toast } from 'sonner'
import VehicleSalePage from './VehicleSalePage'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { deCommon } from '@/test/de-common'
import { deVehicleStock } from '@/test/de-vehicleStock'
import deErrors from '../../../../../locales/de/errors.json'
import { formattedCurrencyPattern } from '@/test/format-assertions'

// Pins page behavior that the other VehicleSalePage specs leave open (AUT-671).
const {
  createSale,
  updateSale,
  finalizeSale,
  upsertTradeIn,
  removeTradeIn,
  downloadKaufvertrag,
  usePdfDownloadMock,
  employees,
} = vi.hoisted(() => ({
  createSale: vi.fn(),
  updateSale: vi.fn(),
  finalizeSale: vi.fn(),
  upsertTradeIn: vi.fn(),
  removeTradeIn: vi.fn(),
  downloadKaufvertrag: vi.fn(),
  usePdfDownloadMock: vi.fn(),
  employees: { list: [] as Array<{ id: string; name: string; isActive: boolean; userId: string | null }> },
}))

// The handover card has its own tests (TradeInValueCard.test.tsx).
vi.mock('@/api/vehicle-sale-trade-in-value', () => ({
  useTradeInValueState: () => ({ data: undefined, isError: false, refetch: vi.fn() }),
}))
vi.mock('@/api/vehicle-sale-financing', () => ({ useSaveVehicleSaleFinancing: () => ({ mutateAsync: vi.fn(), isPending: false }) }))
vi.mock('@/api/vehicle-stock')
const handOver = vi.hoisted(() => ({ value: { ending: [], notKept: [], keepIds: [], setKeepIds: () => {} } }))
vi.mock('@/pages/vehicles/use-hand-over', () => ({ useHandOver: () => handOver.value }))
// The open financing has its own component tests (AUT-4601).
vi.mock('@/components/vehicle-stock/loan/VehicleLoanSection', () => ({ PurchaseLoanSection: () => null }))
vi.mock('@/api/customers', () => ({ useCustomer: () => ({ data: undefined }) }))
vi.mock('@/api/employees', () => ({ useEmployees: () => ({ data: { data: employees.list } }) }))
vi.mock('@/api/vehicle-lookup', () => ({ useVehicleLookup: () => ({ vehicles: [], isError: false }), useCustomerVehicles: () => ({ vehicles: [], isError: false }) }))
vi.mock('@/api/vehicle-listing', () => ({ useVehicleListing: () => ({ data: null }) }))
vi.mock('@/api/vehicle-notices', () => ({
  useVehicleNotices: vi.fn(() => ({ data: { data: [], open_count: 0 } })),
  useAddNoticeTask: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/api/vehicle-nova-status', () => ({ useVehicleNovaStatus: () => ({ data: undefined }) }))
vi.mock('@/api/nova', () => ({
  useNovaCalculate: () => ({ mutate: vi.fn(), reset: vi.fn(), data: undefined, error: null, isPending: false }),
}))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ onChange }: { onChange: (customer: unknown) => void }) => (
    <div>
      <button type="button" onClick={() => onChange(privateBuyer)}>pick private buyer</button>
      <button type="button" onClick={() => onChange(companyBuyer)}>pick company buyer</button>
      <button type="button" onClick={() => onChange(null)}>clear buyer</button>
    </div>
  ),
}))
vi.mock('@/components/status/StatusBadge', () => ({
  StatusBadge: ({ status, label }: { status: string; label?: string }) => <span>{label ?? status}</span>,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/hooks/usePdfDownload', () => ({
  usePdfDownload: (config: unknown) => {
    usePdfDownloadMock(config)
    return { download: downloadKaufvertrag, isLoading: false, isDownloading: false }
  },
}))

const privateBuyer = { id: 'buyer-2', type: 'PRIVATE', first_name: 'Private', last_name: 'Buyer', email: '' }
const companyBuyer = { id: 'buyer-3', type: 'COMPANY', first_name: '', last_name: '', company_name: 'Fleet GmbH', email: '' }

const existingSale = {
  id: 'sale-1',
  sale_number: 'VS-2026-0001',
  status: 'DRAFT',
  vehicle_id: 'vehicle-1',
  customer_id: 'buyer-1',
  sale_price: 12000,
  contract_concluded_at: '2026-10-01',
  customer: {
    id: 'buyer-1',
    type: 'PRIVATE',
    first_name: 'Example',
    last_name: 'Buyer',
    email: 'buyer@example.test',
  },
}

const stockVehicle = {
  id: 'vehicle-1',
  year: 2018,
  make: 'Volkswagen',
  model: 'Golf',
  cost_basis: 10000,
  first_registration_date: '2020-01-02',
  co2_wltp_g_km: 145,
  co2_nedc_g_km: null,
  typenschein_no: 'TS-1',
  nova_class: 'STANDARD',
}

const sale = deVehicleStock.sale
const consumerCheckboxName = sale.warranty.consumerBuyer
const shorteningCheckboxName = sale.warranty.shorteningNegotiated

function asMock(fn: unknown) {
  return fn as ReturnType<typeof vi.fn>
}

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>
}

function renderSalePage(path = '/vehicle-stock/sales/sale-1') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <EntityActionConfirmHost />
      <Routes>
        <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
        <Route path="*" element={null} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  )
}

function currentLocation() {
  return screen.getByTestId('location').textContent
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  employees.list = []
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-20T09:00:00.000Z'))
  asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: existingSale })
  asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: stockVehicle })
  asMock(vehicleStockApi.useCreateVehicleSale).mockReturnValue({ mutateAsync: createSale })
  asMock(vehicleStockApi.useUpdateVehicleSale).mockReturnValue({ mutateAsync: updateSale })
  asMock(vehicleStockApi.useFinalizeVehicleSale).mockReturnValue({ mutateAsync: finalizeSale })
  asMock(vehicleStockApi.useUpsertVehicleSaleTradeIn).mockReturnValue({ mutateAsync: upsertTradeIn })
  asMock(vehicleStockApi.useRemoveVehicleSaleTradeIn).mockReturnValue({ mutateAsync: removeTradeIn })
  updateSale.mockResolvedValue(undefined)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** Finalize opens a confirmation first; the sale is only invoiced after it is confirmed. */
function clickFinalizeAndConfirm() {
  fireEvent.click(screen.getByRole('button', { name: sale.finalizeInvoice }))
  fireEvent.click(screen.getByRole('button', { name: sale.confirm.confirmLabel }))
}

/** The Kaufvertrag entries (AUT-3587) of a sale that has none. */
const EMPTY_CONTRACT_REQUEST = contractFacts(EMPTY_CONTRACT_VALUES, false)

describe('VehicleSalePage new sale', () => {
  beforeEach(() => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: undefined })
  })

  it('creates the sale once buyer and price are set, then replaces the URL with the new sale', async () => {
    createSale.mockResolvedValue({ id: 'sale-new' })
    renderSalePage('/vehicle-stock/sales/new?vehicleId=vehicle-1')

    expect(screen.getByLabelText(sale.contractDate)).toHaveValue('20.10.2026')
    fireEvent.click(screen.getByRole('button', { name: 'pick private buyer' }))
    fireEvent.change(screen.getByLabelText(sale.salePriceGross), { target: { value: '15000' } })
    await advance(749)
    expect(createSale).not.toHaveBeenCalled()
    await advance(1)

    expect(createSale).toHaveBeenCalledTimes(1)
    expect(createSale).toHaveBeenCalledWith({
      vehicle_id: 'vehicle-1',
      customer_id: 'buyer-2',
      sale_price: 15000,
      contract_concluded_at: '2026-10-20',
      handed_over_at: undefined,
      buyer_is_consumer: true,
      gewaehrleistung_shortened_negotiated: false,
      gewaehrleistung_note: null,
      garantie_months: null,
      garantie_terms: null,
      ...EMPTY_CONTRACT_REQUEST,
    })
    expect(currentLocation()).toBe('/vehicle-stock/sales/sale-new')
    expect(screen.getByText(sale.saveStatus.saved)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: sale.downloadKaufvertrag })).toBeEnabled()
    expect(screen.getByRole('button', { name: sale.finalizeInvoice })).toBeEnabled()
  })

  it('AUT-1737: preselects the seller of the signed-in user and creates the sale with it', async () => {
    employees.list = [
      { id: 'emp-2', name: 'Zora Zeller', isActive: true, userId: null },
      { id: 'emp-own', name: 'Anna Alt', isActive: true, userId: 'user-1' },
    ]
    createSale.mockResolvedValue({ id: 'sale-new' })
    renderSalePage('/vehicle-stock/sales/new?vehicleId=vehicle-1')

    expect(screen.getByRole('combobox', { name: deVehicleStock.seller.label })).toHaveValue('emp-own')
    fireEvent.click(screen.getByRole('button', { name: 'pick private buyer' }))
    fireEvent.change(screen.getByLabelText(sale.salePriceGross), { target: { value: '15000' } })
    await advance(750)

    expect(createSale).toHaveBeenCalledWith(expect.objectContaining({ seller_employee_id: 'emp-own' }))
  })

  it('AUT-1737: saves another seller picked before the sale exists', async () => {
    employees.list = [
      { id: 'emp-2', name: 'Zora Zeller', isActive: true, userId: null },
      { id: 'emp-own', name: 'Anna Alt', isActive: true, userId: 'user-1' },
    ]
    createSale.mockResolvedValue({ id: 'sale-new' })
    renderSalePage('/vehicle-stock/sales/new?vehicleId=vehicle-1')

    fireEvent.change(screen.getByRole('combobox', { name: deVehicleStock.seller.label }), { target: { value: 'emp-2' } })
    fireEvent.click(screen.getByRole('button', { name: 'pick private buyer' }))
    fireEvent.change(screen.getByLabelText(sale.salePriceGross), { target: { value: '15000' } })
    await advance(750)

    expect(createSale).toHaveBeenCalledWith(expect.objectContaining({ seller_employee_id: 'emp-2' }))
  })

  it('updates the created sale on the next edit instead of creating a second one', async () => {
    createSale.mockResolvedValue({ id: 'sale-new' })
    const createdSale = {
      ...existingSale,
      id: 'sale-new',
      customer_id: 'buyer-2',
      sale_price: 15000,
      contract_concluded_at: '2026-10-20',
      customer: privateBuyer,
    }
    asMock(vehicleStockApi.useVehicleSale).mockImplementation((id: string) => ({
      data: id === 'sale-new' ? createdSale : undefined,
    }))
    renderSalePage('/vehicle-stock/sales/new?vehicleId=vehicle-1')

    fireEvent.click(screen.getByRole('button', { name: 'pick private buyer' }))
    fireEvent.change(screen.getByLabelText(sale.salePriceGross), { target: { value: '15000' } })
    await advance(750)
    fireEvent.change(screen.getByLabelText(sale.warranty.note), { target: { value: 'Gebrauchtwagen' } })
    await advance(750)

    expect(createSale).toHaveBeenCalledTimes(1)
    expect(updateSale).toHaveBeenCalledTimes(1)
    expect(updateSale).toHaveBeenCalledWith({
      id: 'sale-new',
      data: {
        customer_id: 'buyer-2',
        seller_employee_id: null,
        sale_price: 15000,
        contract_concluded_at: '2026-10-20',
        handed_over_at: null,
        buyer_is_consumer: true,
        gewaehrleistung_shortened_negotiated: false,
        gewaehrleistung_note: 'Gebrauchtwagen',
        garantie_months: null,
        garantie_terms: null,
        ...EMPTY_CONTRACT_REQUEST,
      },
    })
  })

  it('does not save while the buyer or the price is missing', async () => {
    renderSalePage('/vehicle-stock/sales/new?vehicleId=vehicle-1')

    fireEvent.change(screen.getByLabelText(sale.salePriceGross), { target: { value: '15000' } })
    await advance(750)
    expect(createSale).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'pick private buyer' }))
    fireEvent.change(screen.getByLabelText(sale.salePriceGross), { target: { value: '' } })
    await advance(750)
    expect(createSale).not.toHaveBeenCalled()
  })

  it('shows the vehicle summary, a back link to the vehicle and no status or invoice link', () => {
    renderSalePage('/vehicle-stock/sales/new?vehicleId=vehicle-1')

    expect(screen.getByRole('heading', { level: 1, name: sale.title })).toBeInTheDocument()
    expect(screen.getByText(`2018 Volkswagen Golf · ${deVehicleStock.tax.margin}`)).toBeInTheDocument()
    expect(screen.queryByText('DRAFT')).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: sale.downloadKaufvertrag })).toBeDisabled()
    expect(screen.getByRole('button', { name: sale.finalizeInvoice })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: sale.backToVehicleAria }))
    expect(currentLocation()).toBe('/vehicle-stock/vehicle-1')
  })

  it('falls back to the generic subtitle and the stock list without a vehicle', () => {
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: undefined })
    renderSalePage('/vehicle-stock/sales/new')

    expect(screen.getByText(sale.subtitleFallback)).toBeInTheDocument()
    expect(screen.queryByLabelText('NoVA-Netto-Preis')).not.toBeInTheDocument()
    expect(screen.getByText(sale.preview.costBasis).nextElementSibling).toHaveTextContent('—')
    expect(screen.getByText(sale.preview.marginVat).nextElementSibling).toHaveTextContent('—')

    fireEvent.click(screen.getByRole('button', { name: sale.backAria }))
    expect(currentLocation()).toBe('/vehicle-stock')
  })
})

describe('VehicleSalePage seller of a saved sale', () => {
  it('AUT-1737: shows the stored seller and saves a change on the draft', async () => {
    employees.list = [
      { id: 'emp-2', name: 'Zora Zeller', isActive: true, userId: null },
      { id: 'emp-own', name: 'Anna Alt', isActive: true, userId: 'user-1' },
    ]
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: { ...existingSale, seller_employee_id: 'emp-2' } })
    renderSalePage()

    const select = screen.getByRole('combobox', { name: deVehicleStock.seller.label })
    expect(select).toHaveValue('emp-2')
    fireEvent.change(select, { target: { value: 'emp-own' } })
    await advance(750)

    expect(updateSale).toHaveBeenCalledWith(expect.objectContaining({
      id: 'sale-1',
      data: expect.objectContaining({ seller_employee_id: 'emp-own' }),
    }))
  })

  it('AUT-1737: keeps an unassigned older sale without a seller instead of preselecting the user', () => {
    employees.list = [{ id: 'emp-own', name: 'Anna Alt', isActive: true, userId: 'user-1' }]
    renderSalePage()

    expect(screen.getByRole('combobox', { name: deVehicleStock.seller.label })).toHaveValue('')
  })
})

describe('VehicleSalePage buyer and Gewährleistung fields', () => {
  it('classifies a picked company buyer as B2B and clears a ticked shortening', async () => {
    renderSalePage()

    fireEvent.click(screen.getByRole('checkbox', { name: shorteningCheckboxName }))
    expect(screen.getByRole('checkbox', { name: shorteningCheckboxName })).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'pick company buyer' }))

    expect(screen.getByRole('checkbox', { name: consumerCheckboxName })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: shorteningCheckboxName })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: shorteningCheckboxName })).toBeDisabled()
    await advance(750)
    expect(updateSale).toHaveBeenCalledWith({
      id: 'sale-1',
      data: expect.objectContaining({
        customer_id: 'buyer-3',
        buyer_is_consumer: false,
        gewaehrleistung_shortened_negotiated: false,
      }),
    })
  })

  it('classifies a picked private buyer as consumer again', () => {
    renderSalePage()

    fireEvent.click(screen.getByRole('button', { name: 'pick company buyer' }))
    fireEvent.click(screen.getByRole('button', { name: 'pick private buyer' }))

    expect(screen.getByRole('checkbox', { name: consumerCheckboxName })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: shorteningCheckboxName })).toBeEnabled()
  })

  it('keeps the classification and the stored buyer when the buyer is cleared', async () => {
    renderSalePage()

    fireEvent.click(screen.getByRole('button', { name: 'clear buyer' }))
    fireEvent.change(screen.getByLabelText(sale.salePriceGross), { target: { value: '14000' } })
    await advance(750)

    expect(screen.getByRole('checkbox', { name: consumerCheckboxName })).toBeChecked()
    expect(updateSale).toHaveBeenCalledWith({
      id: 'sale-1',
      data: expect.objectContaining({ customer_id: 'buyer-1', sale_price: 14000, buyer_is_consumer: true }),
    })
  })

  it('unticks the shortening when the buyer is marked as not a consumer', async () => {
    renderSalePage()

    fireEvent.click(screen.getByRole('checkbox', { name: shorteningCheckboxName }))
    fireEvent.click(screen.getByRole('checkbox', { name: consumerCheckboxName }))
    fireEvent.click(screen.getByRole('checkbox', { name: consumerCheckboxName }))

    expect(screen.getByRole('checkbox', { name: shorteningCheckboxName })).not.toBeChecked()
    await advance(750)
    expect(updateSale).not.toHaveBeenCalled()
  })

  it('sends a ticked shortening only for a consumer buyer and saves the warranty note', async () => {
    renderSalePage()

    fireEvent.click(screen.getByRole('checkbox', { name: shorteningCheckboxName }))
    fireEvent.change(screen.getByLabelText(sale.warranty.note), { target: { value: 'Ohne Batterie' } })
    await advance(750)

    expect(updateSale).toHaveBeenCalledWith({
      id: 'sale-1',
      data: expect.objectContaining({ gewaehrleistung_shortened_negotiated: true, gewaehrleistung_note: 'Ohne Batterie' }),
    })
  })

  it('hydrates the stored dates, warranty note and Garantie from the sale', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: {
        ...existingSale,
        sale_price: '12500.00',
        contract_concluded_at: '2026-09-30T00:00:00.000Z',
        handed_over_at: '2026-10-02T00:00:00.000Z',
        gewaehrleistung_note: 'Ohne Batterie',
        garantie_months: 24,
        garantie_terms: 'Nur Motor',
      },
    })
    renderSalePage()

    expect(screen.getByLabelText(sale.salePriceGross)).toHaveValue('12.500,00')
    expect(screen.getByLabelText(sale.contractDate)).toHaveValue('30.09.2026')
    expect(screen.getByLabelText(sale.handoverDate)).toHaveValue('02.10.2026')
    expect(screen.getByLabelText(sale.warranty.note)).toHaveValue('Ohne Batterie')
    expect(screen.getByLabelText(sale.warranty.monthsAria)).toHaveValue(24)
    expect(screen.getByLabelText(sale.warranty.terms)).toHaveValue('Nur Motor')
    expect(screen.getByLabelText(sale.warranty.terms)).toBeEnabled()
  })
})

describe('VehicleSalePage save status', () => {
  it('shows saving while the autosave runs and disables the header actions', async () => {
    let resolveUpdate: () => void = () => undefined
    updateSale.mockReturnValueOnce(new Promise<void>((resolve) => { resolveUpdate = resolve }))
    renderSalePage()

    fireEvent.change(screen.getByLabelText(sale.salePriceGross), { target: { value: '14000' } })
    await advance(750)

    expect(screen.getByText(sale.saveStatus.saving)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: sale.downloadKaufvertrag })).toBeDisabled()
    expect(screen.getByRole('button', { name: sale.finalizeInvoice })).toBeDisabled()

    await act(async () => {
      resolveUpdate()
      await Promise.resolve()
    })
    expect(screen.getByText(sale.saveStatus.saved)).toBeInTheDocument()
    expect(screen.queryByText(sale.saveStatus.saving)).not.toBeInTheDocument()
  })

  it('reports a failed autosave with the fallback message', async () => {
    updateSale.mockRejectedValueOnce(new Error('network down'))
    renderSalePage()

    fireEvent.change(screen.getByLabelText(sale.salePriceGross), { target: { value: '14000' } })
    await advance(750)

    expect(toast.error).toHaveBeenCalledWith(sale.saveFailed)
    expect(screen.getByText(sale.saveStatus.error)).toBeInTheDocument()
  })
})

describe('VehicleSalePage finalize', () => {
  it('confirms the invoice and opens it', async () => {
    finalizeSale.mockResolvedValue({ invoice: { id: 'invoice-9' } })
    renderSalePage()

    clickFinalizeAndConfirm()
    await advance(0)

    expect(updateSale).not.toHaveBeenCalled()
    expect(finalizeSale).toHaveBeenCalledWith({
      id: 'sale-1',
      confirmed: { sale_price: 12000, customer_id: 'buyer-1', trade_in: null },
    })
    expect(toast.success).toHaveBeenCalledWith(sale.invoicedSuccess)
    expect(currentLocation()).toBe('/sales/invoices/invoice-9')
  })

  it('returns to the stock list when finalizing gives no invoice', async () => {
    finalizeSale.mockResolvedValue({ invoice: null })
    renderSalePage()

    clickFinalizeAndConfirm()
    await advance(0)

    expect(currentLocation()).toBe('/vehicle-stock')
  })

  it('cancels a pending autosave and saves its facts once before finalizing', async () => {
    finalizeSale.mockResolvedValue({ invoice: { id: 'invoice-9' } })
    renderSalePage()

    fireEvent.change(screen.getByLabelText(sale.salePriceGross), { target: { value: '14000' } })
    clickFinalizeAndConfirm()
    await advance(750)

    expect(updateSale).toHaveBeenCalledTimes(1)
    expect(updateSale).toHaveBeenCalledWith({ id: 'sale-1', data: expect.objectContaining({ sale_price: 14000 }) })
    expect(finalizeSale).toHaveBeenCalledTimes(1)
  })

  it('reports a failed finalize with the fallback message and re-enables the action', async () => {
    finalizeSale.mockRejectedValue(new Error('boom'))
    renderSalePage()

    clickFinalizeAndConfirm()
    await advance(0)

    expect(toast.error).toHaveBeenCalledWith(sale.finalizeFailed)
    expect(screen.getByRole('button', { name: sale.finalizeInvoice })).toBeEnabled()
    expect(currentLocation()).toBe('/vehicle-stock/sales/sale-1')
  })

  it('names the tax case without an account and offers the way to its row (AUT-4866)', async () => {
    const params = { taxCase: 'IC_SUPPLY', legalEntityId: 'le-1' }
    finalizeSale.mockRejectedValue(
      Object.assign(new Error('api'), { status: 422, data: { statusCode: 422, code: 'ACCOUNTING_MAPPING_INCOMPLETE', params } }),
    )
    renderSalePage()

    clickFinalizeAndConfirm()
    await advance(0)

    expect(toast.error).toHaveBeenCalledWith(deErrors.taxCaseAccountMissing.IC_SUPPLY, {
      action: { label: deCommon.taxCaseAccount.open, onClick: expect.any(Function) },
    })
  })
})

describe('VehicleSalePage finalize of a sale changed elsewhere', () => {
  const changedElsewhere = { response: { status: 409, data: { code: 'VEHICLE_SALE_DRAFT_CHANGED' } } }
  const changedSale = { ...existingSale, sale_price: 7600, customer_id: 'buyer-2', customer: privateBuyer }

  function mockReload(isError = false, reloadedSale: object = changedSale) {
    let current = { ...existingSale, sale_price: 7300 }
    const refetch = vi.fn(async () => {
      if (!isError) current = reloadedSale as typeof current
      return { isError }
    })
    asMock(vehicleStockApi.useVehicleSale).mockImplementation(() => ({ data: current, refetch }))
    finalizeSale.mockRejectedValueOnce(changedElsewhere).mockResolvedValue({ invoice: { id: 'invoice-9' } })
    return refetch
  }

  it('AUT-4398: shows the new values with a message and invoices only after a new confirmation', async () => {
    const refetch = mockReload()
    renderSalePage()

    clickFinalizeAndConfirm()
    await advance(0)

    expect(refetch).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alert')).toHaveTextContent(sale.changedNotice)
    expect(screen.getByLabelText(sale.salePriceGross)).toHaveValue('7.600,00')
    expect(toast.error).not.toHaveBeenCalled()
    await advance(750)
    expect(updateSale).not.toHaveBeenCalled()
    expect(finalizeSale).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: sale.finalizeInvoice }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent(formattedCurrencyPattern(7600))
    fireEvent.click(screen.getByRole('button', { name: sale.confirm.confirmLabel }))
    await advance(0)

    expect(finalizeSale).toHaveBeenLastCalledWith({
      id: 'sale-1',
      confirmed: { sale_price: 7600, customer_id: 'buyer-2', trade_in: null },
    })
    expect(currentLocation()).toBe('/sales/invoices/invoice-9')
  })

  it('AUT-4543: shows the invoiced sale when cancelling it is refused as no longer a draft', async () => {
    const refetch = mockReload(false, { ...changedSale, status: 'INVOICED' })
    finalizeSale.mockReset() // drops the queued finalize refusal, which this test never uses
    const notDraft = { response: { status: 409, data: { code: 'VEHICLE_SALE_NOT_DRAFT' } } }
    asMock(vehicleStockApi.useCancelVehicleSale).mockReturnValue({ mutateAsync: vi.fn().mockRejectedValue(notDraft) })
    renderSalePage()

    fireEvent.click(screen.getByRole('button', { name: sale.cancel.action }))
    fireEvent.change(screen.getByLabelText(sale.cancel.reasonLabel), { target: { value: 'Storno' } })
    fireEvent.click(screen.getByRole('button', { name: sale.cancel.submit }))
    await advance(0)

    expect(refetch).toHaveBeenCalledTimes(1)
    expect(screen.getByText('INVOICED')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: sale.cancel.action })).not.toBeInTheDocument()
    expect(screen.queryByTestId('vehicle-sale-cancel-dialog')).not.toBeInTheDocument()
  })

  it('AUT-4398: reports the refusal as a toast when the new values cannot be loaded', async () => {
    mockReload(true)
    renderSalePage()

    clickFinalizeAndConfirm()
    await advance(0)

    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(sale.changedNotice)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: sale.finalizeInvoice })).toBeEnabled()
  })

  it('AUT-4398: sends the trade-in the confirmation showed', async () => {
    const trade_in_purchase = {
      id: 'purchase-1', vin: 'WVWZZZ1KZAW000001', make: 'Skoda', model: 'Octavia', year: 2016,
      mileage: 98000, first_registration_date: '2016-03-01', purchase_price: 2000, plate: null,
    }
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: { ...existingSale, trade_in_purchase } })
    finalizeSale.mockResolvedValue({ invoice: { id: 'invoice-9' } })
    renderSalePage()

    clickFinalizeAndConfirm()
    await advance(0)

    expect(finalizeSale).toHaveBeenCalledWith({
      id: 'sale-1',
      confirmed: expect.objectContaining({ trade_in: { vin: 'WVWZZZ1KZAW000001', allowance: 2000 } }),
    })
  })
})

describe('VehicleSalePage Kaufvertrag download', () => {
  it('names the PDF after the sale number and checks the generation error on the sale', () => {
    renderSalePage()

    const config = usePdfDownloadMock.mock.calls.at(-1)?.[0] as {
      filename: () => string
      checkGenerationFailed: () => unknown
      messages: { success: string; errorFallback: string }
    }
    expect(config.filename()).toBe('kaufvertrag-vs_2026_0001.pdf')
    config.checkGenerationFailed()
    expect(vehicleStockApi.fetchVehicleSaleKaufvertragGenerationError).toHaveBeenCalledWith('sale-1')
    expect(config.messages).toEqual({ success: sale.pdf.success, errorFallback: sale.pdf.errorFallback })
  })

  it('saves an edit still inside the autosave window once, then downloads', async () => {
    renderSalePage()

    fireEvent.change(screen.getByLabelText(sale.salePriceGross), { target: { value: '14000' } })
    fireEvent.click(screen.getByRole('button', { name: sale.downloadKaufvertrag }))
    await advance(750)

    expect(updateSale).toHaveBeenCalledTimes(1)
    expect(updateSale).toHaveBeenCalledWith({ id: 'sale-1', data: expect.objectContaining({ sale_price: 14000 }) })
    expect(downloadKaufvertrag).toHaveBeenCalledTimes(1)
    expect(updateSale.mock.invocationCallOrder[0]).toBeLessThan(downloadKaufvertrag.mock.invocationCallOrder[0])
  })

  it('does not download while the sale price is missing', async () => {
    renderSalePage()

    fireEvent.change(screen.getByLabelText(sale.salePriceGross), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: sale.downloadKaufvertrag }))
    await advance(0)

    expect(downloadKaufvertrag).not.toHaveBeenCalled()
    expect(updateSale).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(sale.saveFailed)
  })
})

describe('VehicleSalePage after the draft', () => {
  const invoicedSale = {
    ...existingSale,
    status: 'INVOICED',
    garantie_months: 12,
    invoice: { id: 'invoice-1', invoice_number: null },
  }

  it('locks the form and the invoice action but still downloads without saving', async () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: invoicedSale })
    renderSalePage()

    for (const label of [
      sale.salePriceGross,
      sale.contractDate,
      sale.handoverDate,
      sale.warranty.note,
      sale.warranty.monthsAria,
      sale.warranty.terms,
    ]) {
      expect(screen.getByLabelText(label)).toBeDisabled()
    }
    expect(screen.getByRole('checkbox', { name: consumerCheckboxName })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: shorteningCheckboxName })).toBeDisabled()
    expect(screen.getByRole('button', { name: sale.finalizeInvoice })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: sale.downloadKaufvertrag }))
    await advance(0)

    expect(updateSale).not.toHaveBeenCalled()
    expect(downloadKaufvertrag).toHaveBeenCalledTimes(1)
  })

  it('shows the status and links the invoice generically when it has no number yet', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: invoicedSale })
    renderSalePage()

    expect(screen.getByText('INVOICED')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: sale.openInvoice })).toHaveAttribute('href', '/sales/invoices/invoice-1')
  })

  it('disables the Kaufvertrag download on a cancelled sale', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: { ...existingSale, status: 'CANCELLED' } })
    renderSalePage()

    expect(screen.getByRole('button', { name: sale.downloadKaufvertrag })).toBeDisabled()
    expect(screen.getByRole('button', { name: sale.finalizeInvoice })).toBeDisabled()
    expect(screen.getByRole('button', { name: sale.finalizeInvoice })).toHaveAccessibleDescription(sale.cancel.finalizeBlocked)
    expect(screen.queryByRole('button', { name: sale.cancel.action })).not.toBeInTheDocument()
  })

  it('opens the cancel dialog from the header of a draft sale', () => {
    asMock(vehicleStockApi.useCancelVehicleSale).mockReturnValue({ mutateAsync: vi.fn() })
    renderSalePage()

    fireEvent.click(screen.getByRole('button', { name: sale.cancel.action }))

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: sale.cancel.submit })).toBeDisabled()
  })
})

describe('VehicleSalePage previews', () => {
  it('prefers the sale cost preview over the vehicle cost basis and shows the margin VAT', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: { ...existingSale, cost_basis_preview: '9500.00', margin_vat_preview: '416.67' },
    })
    renderSalePage()

    expect(screen.getByText(sale.preview.costBasis).nextElementSibling).toHaveTextContent(formattedCurrencyPattern(9500))
    expect(screen.getByText(sale.preview.marginVat).nextElementSibling).toHaveTextContent(formattedCurrencyPattern(416.67))
    expect(screen.getByText(sale.preview.taxMode).nextElementSibling).toHaveTextContent(deVehicleStock.tax.margin)
  })

  it('falls back to the vehicle cost basis and a dash for a missing margin VAT', () => {
    renderSalePage()

    expect(screen.getByText(sale.preview.costBasis).nextElementSibling).toHaveTextContent(formattedCurrencyPattern(10000))
    expect(screen.getByText(sale.preview.marginVat).nextElementSibling).toHaveTextContent('—')
  })

  it('summarizes a saved trade-in with its allowance and the amount due', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: {
        ...existingSale,
        trade_in_purchase: {
          id: 'purchase-1',
          purchase_number: 'VP-2026-0002',
          status: 'DRAFT',
          vin: 'TRDNB000000000001',
          make: 'Skoda',
          model: 'Octavia',
          year: 2016,
          mileage: 98000,
          first_registration_date: '2016-03-01',
          plate: null,
          color: null,
          purchase_price: '5000.00',
        },
      },
    })
    renderSalePage()

    expect(screen.getByText('2016 Skoda Octavia')).toBeInTheDocument()
    expect(screen.getByText(sale.tradeIn.allowance).nextElementSibling).toHaveTextContent(formattedCurrencyPattern(5000))
    expect(screen.getByText(sale.tradeIn.amountDue).nextElementSibling).toHaveTextContent('—')
  })

  it('shows no trade-in summary without a saved trade-in', () => {
    renderSalePage()

    expect(screen.queryByText(sale.tradeIn.allowance)).not.toBeInTheDocument()
  })
})
