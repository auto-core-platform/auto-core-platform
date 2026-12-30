import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import VehicleSalePage from './VehicleSalePage'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { expectFieldErrorLinked, expectFieldValid } from '@/test/form-a11y'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { formattedCurrencyPattern } from '@/test/format-assertions'
import { toast } from 'sonner'
import { deVehicleStock } from '@/test/de-vehicleStock'
import deErrors from '../../../../../locales/de/errors.json'

const {
  createSale,
  updateSale,
  finalizeSale,
  upsertTradeIn,
  removeTradeIn,
  calculateNova,
  resetNova,
  downloadKaufvertrag,
  usePdfDownloadMock,
  sessionCapabilities,
  listingState,
} = vi.hoisted(() => ({
  listingState: { value: null as unknown },
  createSale: vi.fn(),
  updateSale: vi.fn(),
  finalizeSale: vi.fn(),
  upsertTradeIn: vi.fn(),
  removeTradeIn: vi.fn(),
  calculateNova: vi.fn(),
  resetNova: vi.fn(),
  downloadKaufvertrag: vi.fn(),
  usePdfDownloadMock: vi.fn(),
  sessionCapabilities: { value: { nova: true, pickerl57a: true, kaufvertragAt: true, willhabenExport: true } as { nova: boolean, pickerl57a: boolean, kaufvertragAt: boolean, willhabenExport: boolean } | null },
}))

const buyerRecord = vi.hoisted(() => ({ value: undefined as { block_level: string; block_reason: string | null } | undefined }))

// The tax case card has its own test (components/tax-case).
vi.mock('@/api/vehicle-sale-nova', () => ({
  useSaveVehicleSaleNova: () => ({ mutateAsync: vi.fn() }),
  useConfirmVehicleSaleNova: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/components/tax-case/TaxCaseCard', () => ({ TaxCaseCard: () => null }))
vi.mock('@/components/tasks/RecordTasksCard', () => ({ RecordTasksCard: () => null }))
vi.mock('@/components/down-payments/DownPaymentsCard', () => ({ DownPaymentsCard: () => null }))
vi.mock('@/api/down-payments', () => ({ useDownPayments: () => ({ data: [] }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/api/auth-session')>(),
  useAuthSession: () => ({ data: { effectiveCapabilities: sessionCapabilities.value } }),
}))
// The handover card has its own tests (TradeInValueCard.test.tsx).
vi.mock('@/api/vehicle-sale-trade-in-value', () => ({
  useTradeInValueState: () => ({ data: undefined, isError: false, refetch: vi.fn() }),
}))
vi.mock('@/api/vehicle-sale-financing', () => ({ useSaveVehicleSaleFinancing: () => ({ mutateAsync: vi.fn(), isPending: false }) }))
vi.mock('@/api/vehicle-stock')
const handOver = vi.hoisted(() => ({ value: { ending: [], notKept: [], keepIds: [], setKeepIds: () => {} } }))
vi.mock('@/pages/vehicles/use-hand-over', () => ({ useHandOver: () => handOver.value }))
vi.mock('@/api/vehicles', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/vehicles')>()), useVehicle: () => ({ data: undefined }) }))
// The open financing has its own component tests (AUT-4601).
vi.mock('@/components/vehicle-stock/loan/VehicleLoanSection', () => ({ PurchaseLoanSection: () => null }))
vi.mock('@/api/customers', () => ({ useCustomer: (id: string) => ({ data: id ? buyerRecord.value : undefined }) }))
vi.mock('@/api/employees', () => ({ useEmployees: () => ({ data: { data: [] } }) }))
vi.mock('@/api/vehicle-lookup', () => ({ useVehicleLookup: () => ({ vehicles: [], isError: false }), useCustomerVehicles: () => ({ vehicles: [], isError: false }) }))
vi.mock('@/api/vehicle-listing', () => ({ useVehicleListing: () => ({ data: listingState.value }) }))
vi.mock('@/api/vehicle-notices', () => ({
  useVehicleNotices: vi.fn(() => ({ data: { data: [], open_count: 0 } })),
  useAddNoticeTask: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
const novaState = vi.hoisted(() => ({ value: undefined as { status: string } | undefined }))
vi.mock('@/api/vehicle-nova-status', () => ({
  useVehicleNovaStatus: (_id: string, enabled: boolean) => ({ data: enabled ? novaState.value : undefined }),
}))
vi.mock('@/api/nova', () => ({
  useNovaCalculate: () => ({ mutate: calculateNova, reset: resetNova, data: undefined, error: null, isPending: false }),
}))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ value, onChange }: { value?: { first_name: string; last_name: string } | null; onChange: (customer: unknown) => void }) => (
    <div>
      <span>Selected buyer</span>
      <span data-testid="buyer">{value ? `${value.first_name} ${value.last_name}` : 'no buyer'}</span>
      <button type="button" onClick={() => onChange({ id: 'cust-max', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', email: '' })}>
        Pick other buyer
      </button>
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

function asMock(fn: unknown) {
  return fn as ReturnType<typeof vi.fn>
}

/** Finalize opens a confirmation first; the sale is only invoiced after it is confirmed. */
function openFinalizeConfirm() {
  fireEvent.click(screen.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice }))
}

function confirmFinalize() {
  fireEvent.click(screen.getByRole('button', { name: deVehicleStock.sale.confirm.confirmLabel }))
}

function clickFinalizeAndConfirm() {
  openFinalizeConfirm()
  confirmFinalize()
}

describe('VehicleSalePage NoVA preview boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listingState.value = null
    sessionCapabilities.value = { nova: true, pickerl57a: true, kaufvertragAt: true, willhabenExport: true }
    vi.useFakeTimers()
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: existingSale })
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: stockVehicle })
    asMock(vehicleStockApi.useCreateVehicleSale).mockReturnValue({ mutateAsync: createSale })
    asMock(vehicleStockApi.useUpdateVehicleSale).mockReturnValue({ mutateAsync: updateSale })
    asMock(vehicleStockApi.useFinalizeVehicleSale).mockReturnValue({ mutateAsync: finalizeSale })
    asMock(vehicleStockApi.useUpsertVehicleSaleTradeIn).mockReturnValue({ mutateAsync: upsertTradeIn })
    asMock(vehicleStockApi.useRemoveVehicleSaleTradeIn).mockReturnValue({ mutateAsync: removeTradeIn })
  })

  it.each([false, null])('does not render or request NoVA when the capability is %s', (enabled) => {
    sessionCapabilities.value = enabled === null ? null : { nova: enabled, pickerl57a: true, kaufvertragAt: true, willhabenExport: true }
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )

    expect(screen.queryByLabelText('NoVA-Netto-Preis')).not.toBeInTheDocument()
    expect(calculateNova).not.toHaveBeenCalled()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it.each([true, false])('warns while the bank still has the papers: %s (AUT-4601)', (missing) => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: { ...existingSale, loan_papers_missing: missing } })
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )

    expect(screen.queryByText(deVehicleStock.loan.papersMissing) !== null).toBe(missing)
  })

  it('keeps the margin-sale update payload unchanged when the NoVA preview is used', async () => {
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
        </Routes>
      </MemoryRouter>,
    )

    const novaPrice = screen.getByLabelText('NoVA-Netto-Preis')
    fireEvent.change(novaPrice, { target: { value: '9999' } })
    fireEvent.click(screen.getByRole('button', { name: 'NoVA berechnen' }))

    expect(calculateNova).toHaveBeenCalledWith({
      vehicleId: 'vehicle-1',
      netPriceEuro: 9999,
    })

    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.salePriceGross), {
      target: { value: '14500' },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })

    expect(updateSale).toHaveBeenCalledTimes(1)
    expect(updateSale).toHaveBeenCalledWith(expect.objectContaining({
      id: 'sale-1',
      data: expect.objectContaining({
        customer_id: 'buyer-1',
        sale_price: 14500,
        buyer_is_consumer: true,
        gewaehrleistung_shortened_negotiated: false,
      }),
    }))
    expect(createSale).not.toHaveBeenCalled()
    expect(finalizeSale).not.toHaveBeenCalled()
  })

  it('points out in the confirmation that the handover is in another month than the invoice', () => {
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )

    // A historical day, so it never falls into the current month.
    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.handoverDate), {
      target: { value: '2020-01-15' },
    })
    openFinalizeConfirm()

    expect(screen.getByRole('alertdialog')).toHaveTextContent(deVehicleStock.sale.confirm.handoverOtherMonth)
    // The confirm host keeps its request outside React, so close it for the next test.
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
  })

  it('sends the payer the user keeps with the finalize (AUT-4697)', async () => {
    const before = handOver.value
    const party = { id: 'party-bill', role: 'BILL_TO', customer: { type: 'COMPANY', company_name: 'Firma GmbH' } }
    handOver.value = { ending: [party], notKept: [], keepIds: ['party-bill'], setKeepIds: () => {} } as never
    finalizeSale.mockResolvedValueOnce({ invoice: { id: 'invoice-1' } })
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )

    expect(screen.getByTestId('handover-parties')).toHaveTextContent('Firma GmbH')
    clickFinalizeAndConfirm()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })

    handOver.value = before
    expect(finalizeSale).toHaveBeenCalledWith(expect.objectContaining({ keepPartyIds: ['party-bill'] }))
  })

  it('saves current warranty edits before finalizing the invoice', async () => {
    let resolveUpdate: (() => void) | undefined
    updateSale.mockReturnValueOnce(new Promise<void>((resolve) => {
      resolveUpdate = resolve
    }))
    finalizeSale.mockResolvedValueOnce({ invoice: { id: 'invoice-1' } })

    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.handoverDate), {
      target: { value: '2026-10-08' },
    })
    clickFinalizeAndConfirm()

    await act(async () => {
      await Promise.resolve()
    })

    expect(updateSale).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ handed_over_at: '2026-10-08' }),
    }))
    expect(finalizeSale).not.toHaveBeenCalled()

    await act(async () => {
      resolveUpdate?.()
      await Promise.resolve()
    })

    expect(updateSale.mock.invocationCallOrder[0]).toBeLessThan(
      finalizeSale.mock.invocationCallOrder[0],
    )
  })

  const tradeInPurchase = (status: 'DRAFT' | 'RECEIVED') => ({
    id: 'purchase-9',
    purchase_number: 'VP-9',
    status,
    vin: 'WVWZZZ6RZEU000001',
    make: 'VW',
    model: 'Polo',
    year: 2014,
    mileage: 90000,
    first_registration_date: null,
    plate: null,
    color: null,
    purchase_price: 7500,
  })
  const bookInLabel = deVehicleStock.sale.tradeIn.bookIn.replace('{{vehicle}}', 'VW Polo')
  const renderSaleWithTradeIn = (saleStatus: string, purchaseStatus: 'DRAFT' | 'RECEIVED') => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: { ...existingSale, status: saleStatus, trade_in_purchase: tradeInPurchase(purchaseStatus) },
    })
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )
  }

  it.each(['INVOICED', 'REVERSED'])('links from the %s sale to booking in the trade-in (AUT-3586)', (status) => {
    renderSaleWithTradeIn(status, 'DRAFT')

    expect(screen.getByRole('link', { name: bookInLabel })).toHaveAttribute('href', '/vehicle-stock/purchases/purchase-9')
  })

  it('links to the purchase of a booked-in trade-in (AUT-3586)', () => {
    renderSaleWithTradeIn('INVOICED', 'RECEIVED')

    expect(screen.getByRole('link', { name: deVehicleStock.sale.tradeIn.openPurchase })).toHaveAttribute('href', '/vehicle-stock/purchases/purchase-9')
    expect(screen.queryByRole('link', { name: bookInLabel })).not.toBeInTheDocument()
  })

  it('offers no booking in before the invoice (AUT-3586)', () => {
    renderSaleWithTradeIn('DRAFT', 'DRAFT')

    expect(screen.queryByRole('link', { name: bookInLabel })).not.toBeInTheDocument()
  })

  it.each([
    ['DRAFT', true],
    ['RECEIVED', false],
  ] as const)('after the invoice, a %s trade-in gets the book-in action on the message: %s (AUT-3586)', async (status, offered) => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: { ...existingSale, trade_in_purchase: tradeInPurchase(status) } })
    finalizeSale.mockResolvedValueOnce({ invoice: { id: 'invoice-1' }, trade_in_purchase_id: 'purchase-9' })
    upsertTradeIn.mockResolvedValue({ trade_in_purchase: tradeInPurchase(status) })
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
          <Route path="/sales/invoices/:id" element={<h1>Invoice route</h1>} />
        </Routes>
      </MemoryRouter>,
    )

    clickFinalizeAndConfirm()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })

    expect(screen.getByRole('heading', { name: 'Invoice route' })).toBeInTheDocument()
    const [, options] = asMock(toast.success).mock.calls.find(([message]) => message === deVehicleStock.sale.invoicedSuccess)!
    expect(options?.action?.label).toBe(offered ? bookInLabel : undefined)
  })

  // Scenario 4 (sell): the fiscal posting waits for the server and only the finalize button shows it is pending.
  it('shows pending only on the finalize button and waits for the server before leaving the page', async () => {
    let resolveFinalize: ((value: unknown) => void) | undefined
    finalizeSale.mockReturnValueOnce(new Promise((resolve) => { resolveFinalize = resolve }))

    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
          <Route path="/sales/invoices/:id" element={<h1>Invoice route</h1>} />
        </Routes>
      </MemoryRouter>,
    )
    const finalizeButton = screen.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice })
    expect(finalizeButton).not.toHaveAttribute('aria-busy', 'true')

    clickFinalizeAndConfirm()
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })

    expect(finalizeSale).toHaveBeenCalledTimes(1)
    expect(finalizeButton).toHaveAttribute('aria-busy', 'true')
    expect(finalizeButton).toBeDisabled()
    expect(finalizeButton).toHaveTextContent(deVehicleStock.sale.finalizeInvoice)
    expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(1)
    expect(screen.queryByText('Invoice route')).not.toBeInTheDocument()

    // A second click while pending sends nothing.
    fireEvent.click(finalizeButton)
    expect(finalizeSale).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveFinalize?.({ invoice: { id: 'invoice-1' } })
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByText('Invoice route')).toBeInTheDocument()
  })

  it('preserves newer edits when an older autosave refreshes the sale query', async () => {
    let resolveUpdate: (() => void) | undefined
    updateSale.mockReturnValueOnce(new Promise<void>((resolve) => {
      resolveUpdate = resolve
    }))
    let renderedSale = { ...existingSale }
    asMock(vehicleStockApi.useVehicleSale).mockImplementation(() => ({ data: renderedSale }))

    const { rerender } = render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.salePriceGross), { target: { value: '14500' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(750) })
    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.contractDate), { target: { value: '2026-09-01' } })
    renderedSale = { ...renderedSale, sale_price: 14500 }
    rerender(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByLabelText(deVehicleStock.sale.contractDate)).toHaveValue('01.09.2026')

    await act(async () => {
      resolveUpdate?.()
      await Promise.resolve()
      await vi.advanceTimersByTimeAsync(750)
    })
    expect(updateSale).toHaveBeenCalledTimes(2)
    expect(updateSale).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ contract_concluded_at: '2026-09-01' }),
    }))
  })

  it('serializes overlapping autosaves and waits for the latest one before finalizing', async () => {
    let resolveFirstSave: (() => void) | undefined
    let resolveSecondSave: (() => void) | undefined
    updateSale
      .mockReturnValueOnce(new Promise<void>((resolve) => { resolveFirstSave = resolve }))
      .mockReturnValueOnce(new Promise<void>((resolve) => { resolveSecondSave = resolve }))
    finalizeSale.mockResolvedValueOnce({ invoice: { id: 'invoice-1' } })

    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.salePriceGross), { target: { value: '14500' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(750) })
    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.contractDate), { target: { value: '2026-09-01' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(750) })
    const finalizeButton = screen.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice })
    fireEvent.click(finalizeButton)

    expect(updateSale).toHaveBeenCalledTimes(1)
    expect(finalizeSale).not.toHaveBeenCalled()
    expect(finalizeButton).toBeDisabled()

    await act(async () => {
      resolveFirstSave?.()
      await Promise.resolve()
    })
    expect(updateSale).toHaveBeenCalledTimes(2)
    expect(updateSale).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        sale_price: 14500,
        contract_concluded_at: '2026-09-01',
      }),
    }))
    expect(resolveSecondSave).toBeDefined()
    expect(finalizeSale).not.toHaveBeenCalled()

    await act(async () => {
      resolveSecondSave?.()
      await vi.runAllTicks()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(finalizeButton).toBeEnabled()
    clickFinalizeAndConfirm()
    await act(async () => { await Promise.resolve() })
    expect(finalizeSale).toHaveBeenCalledWith(expect.objectContaining({ id: 'sale-1' }))
  })

  it('defaults a private buyer to consumer and requires explicit agreement for shortening', () => {
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
        </Routes>
      </MemoryRouter>,
    )

    const consumerCheckbox = screen.getByRole('checkbox', { name: 'Käufer:in ist Verbraucher:in' })
    const shorteningCheckbox = screen.getByRole('checkbox', { name: deVehicleStock.sale.warranty.shorteningNegotiated })
    expect(consumerCheckbox).toBeChecked()
    expect(shorteningCheckbox).not.toBeChecked()
    // AUT-3600: the label is the 44px touch target of the small box.
    expect(consumerCheckbox.closest('label')).toHaveClass('min-h-11')
    expect(shorteningCheckbox.closest('label')).toHaveClass('min-h-11')
    const infoButton = screen.getByRole('button', { name: deVehicleStock.sale.warranty.repairsNoteAria })
    expect(infoButton).toBeInTheDocument()
    fireEvent.click(infoButton)
    expect(screen.getByText('Verlängerungen durch Reparaturen werden nicht erfasst.')).toBeInTheDocument()
    fireEvent.click(shorteningCheckbox)
    fireEvent.click(consumerCheckbox)
    expect(shorteningCheckbox).toBeDisabled()
  })

  it('defaults a company buyer to B2B and disables the shortening agreement', async () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: {
      ...existingSale,
      customer: { ...existingSale.customer, type: 'COMPANY' },
      buyer_is_consumer: null,
    } })
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
        </Routes>
      </MemoryRouter>,
    )
    await act(async () => { await Promise.resolve() })
    expect(screen.getByRole('checkbox', { name: 'Käufer:in ist Verbraucher:in' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: deVehicleStock.sale.warranty.shorteningNegotiated })).toBeDisabled()
  })

  it('preserves the stored buyer classification when reopening an existing sale', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: {
      ...existingSale,
      buyer_is_consumer: false,
      customer: { ...existingSale.customer, type: 'PRIVATE' },
    } })
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByRole('checkbox', { name: 'Käufer:in ist Verbraucher:in' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: deVehicleStock.sale.warranty.shorteningNegotiated })).toBeDisabled()
  })
})

describe('VehicleSalePage Kaufvertrag PDF and Garantie', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    sessionCapabilities.value = { nova: true, pickerl57a: true, kaufvertragAt: true, willhabenExport: true }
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

  function renderSalePage(path = '/vehicle-stock/sales/sale-1') {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('does not render the Kaufvertrag download when kaufvertragAt is off', () => {
    sessionCapabilities.value = { nova: true, pickerl57a: true, kaufvertragAt: false, willhabenExport: true }
    renderSalePage()

    expect(
      screen.queryByRole('button', { name: deVehicleStock.sale.downloadKaufvertrag }),
    ).not.toBeInTheDocument()
  })

  it('saves the Garantie duration and terms with the sale', async () => {
    renderSalePage()

    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.warranty.monthsAria), {
      target: { value: '12' },
    })
    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.warranty.terms), {
      target: { value: 'Motorschaden ausgenommen' },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })

    expect(updateSale).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        garantie_months: 12,
        garantie_terms: 'Motorschaden ausgenommen',
      }),
    }))
  })

  it('does not save an out-of-range Garantie duration and says which range applies', async () => {
    renderSalePage()

    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.warranty.monthsAria), {
      target: { value: '0' },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })

    expect(updateSale).not.toHaveBeenCalled()
    expect(screen.getByText(deVehicleStock.sale.warranty.monthsError)).toBeTruthy()
  })

  it('links the Garantie duration error to its input', () => {
    renderSalePage()
    const input = screen.getByLabelText(deVehicleStock.sale.warranty.monthsAria)
    expectFieldValid(input)

    fireEvent.change(input, { target: { value: '0' } })

    expectFieldErrorLinked(input, deVehicleStock.sale.warranty.monthsError)
    expect(screen.getByText(deVehicleStock.sale.warranty.monthsError)).toHaveAttribute('role', 'alert')
  })

  it('blocks the negotiated one-year period in the UI when the vehicle is too new for the handover date', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: { ...existingSale, buyer_is_consumer: true, handed_over_at: '2026-10-08T00:00:00.000Z' },
    })
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({
      data: { ...stockVehicle, first_registration_date: '2026-06-01' },
    })

    renderSalePage()

    expect(screen.getByLabelText(deVehicleStock.sale.warranty.shorteningNegotiated)).toBeDisabled()
    expect(
      screen.getByText('Die Erstzulassung muss mehr als ein Jahr vor der Übergabe liegen.'),
    ).toBeTruthy()
    expect(screen.getByLabelText(deVehicleStock.sale.warranty.shorteningNegotiated)).toHaveAccessibleDescription(
      'Die Erstzulassung muss mehr als ein Jahr vor der Übergabe liegen.',
    )
    expect(screen.getByLabelText(deVehicleStock.sale.warranty.shorteningNegotiated)).toHaveAttribute('aria-invalid', 'false')
  })

  it('marks the shortening checkbox invalid when it is ticked and its reason applies', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: {
        ...existingSale,
        buyer_is_consumer: true,
        handed_over_at: '2026-10-08T00:00:00.000Z',
        gewaehrleistung_shortened_negotiated: true,
      },
    })
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({
      data: { ...stockVehicle, first_registration_date: '2026-06-01' },
    })

    renderSalePage()

    const checkbox = screen.getByLabelText(deVehicleStock.sale.warranty.shorteningNegotiated)
    expect(checkbox).toBeChecked()
    expect(checkbox).toBeEnabled()
    expect(checkbox).toHaveAttribute('aria-invalid', 'true')
    expect(checkbox).toHaveAccessibleDescription('Die Erstzulassung muss mehr als ein Jahr vor der Übergabe liegen.')
  })

  it('generates and downloads the Kaufvertrag PDF through the shared download hook', async () => {
    renderSalePage()

    const button = screen.getByRole('button', { name: deVehicleStock.sale.downloadKaufvertrag })
    expect(button).toBeEnabled()
    fireEvent.click(button)
    await act(async () => {
      await Promise.resolve()
    })

    expect(downloadKaufvertrag).toHaveBeenCalledTimes(1)
    const config = usePdfDownloadMock.mock.calls.at(-1)?.[0] as {
      postUrl: () => string
      getUrl: () => string
    }
    expect(config.postUrl()).toBe('/api/vehicle-sales/sale-1/kaufvertrag/pdf')
    expect(config.getUrl()).toBe('/api/vehicle-sales/sale-1/kaufvertrag/pdf')
  })

  it('does not download the Kaufvertrag PDF while the Garantie duration is out of range', async () => {
    renderSalePage()

    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.warranty.monthsAria), {
      target: { value: '0' },
    })
    fireEvent.click(screen.getByRole('button', { name: deVehicleStock.sale.downloadKaufvertrag }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(downloadKaufvertrag).not.toHaveBeenCalled()
    expect(updateSale).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(deVehicleStock.sale.saveFailed)
  })

  it('clears the Garantie terms when the duration is removed, so no terms are saved without one', async () => {
    renderSalePage()

    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.warranty.monthsAria), {
      target: { value: '12' },
    })
    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.warranty.terms), {
      target: { value: 'Motorschaden ausgenommen' },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })
    expect(updateSale).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        garantie_months: 12,
        garantie_terms: 'Motorschaden ausgenommen',
      }),
    }))

    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.warranty.monthsAria), {
      target: { value: '' },
    })
    expect(screen.getByLabelText(deVehicleStock.sale.warranty.terms)).toBeDisabled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })

    expect(updateSale).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ garantie_months: null, garantie_terms: null }),
    }))
  })

  it('keeps the Kaufvertrag PDF action disabled until the sale has been saved', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: undefined })

    renderSalePage('/vehicle-stock/sales/new?vehicleId=vehicle-1')

    expect(screen.getByRole('button', { name: deVehicleStock.sale.downloadKaufvertrag })).toBeDisabled()
  })
})

describe('VehicleSalePage trade-in', () => {
  const ti = deVehicleStock.sale.tradeIn
  const savedTradeIn = {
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
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: { ...existingSale, trade_in_purchase: null } })
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: stockVehicle })
    asMock(vehicleStockApi.useCreateVehicleSale).mockReturnValue({ mutateAsync: createSale })
    asMock(vehicleStockApi.useUpdateVehicleSale).mockReturnValue({ mutateAsync: updateSale })
    asMock(vehicleStockApi.useFinalizeVehicleSale).mockReturnValue({ mutateAsync: finalizeSale })
    asMock(vehicleStockApi.useUpsertVehicleSaleTradeIn).mockReturnValue({ mutateAsync: upsertTradeIn })
    asMock(vehicleStockApi.useRemoveVehicleSaleTradeIn).mockReturnValue({ mutateAsync: removeTradeIn })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  function renderSalePage() {
    return render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('shows the save-first hint behind an info icon only while the sale is unsaved', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: undefined })
    const { unmount } = render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/new?vehicleId=veh-1']}>
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: ti.hintSaveFirstAria })).toBeInTheDocument()
    expect(screen.queryByText(ti.hintSaveFirst)).not.toBeInTheDocument()
    unmount()

    renderSalePage()
    expect(screen.queryByRole('button', { name: ti.hintSaveFirstAria })).not.toBeInTheDocument()
  })

  it('autosaves a valid trade-in after the debounce window and shows the amount due', async () => {
    upsertTradeIn.mockResolvedValue({ ...existingSale, trade_in_purchase: null })
    renderSalePage()

    fireEvent.change(screen.getByLabelText(ti.allowanceLabel), { target: { value: '5000' } })
    fireEvent.change(screen.getByLabelText(ti.vin), { target: { value: 'trdnb000000000001' } })
    fireEvent.change(screen.getByLabelText(ti.make), { target: { value: 'Skoda' } })
    fireEvent.change(screen.getByLabelText(ti.model), { target: { value: 'Octavia' } })
    fireEvent.change(screen.getByLabelText(ti.year), { target: { value: '2016' } })
    expect(screen.getByText(new RegExp(ti.amountDue))).toBeInTheDocument()
    expect(screen.getByText(formattedCurrencyPattern(7000))).toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })

    expect(upsertTradeIn).toHaveBeenCalledTimes(1)
    expect(upsertTradeIn).toHaveBeenCalledWith({
      id: 'sale-1',
      data: expect.objectContaining({
        allowance: 5000,
        vin: 'TRDNB000000000001',
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
      }),
    })
  })

  it('does not save a trade-in whose allowance exceeds the sale price', async () => {
    renderSalePage()

    fireEvent.change(screen.getByLabelText(ti.allowanceLabel), { target: { value: '13000' } })
    fireEvent.change(screen.getByLabelText(ti.vin), { target: { value: 'TRDNB000000000001' } })
    fireEvent.change(screen.getByLabelText(ti.make), { target: { value: 'Skoda' } })
    fireEvent.change(screen.getByLabelText(ti.model), { target: { value: 'Octavia' } })
    fireEvent.change(screen.getByLabelText(ti.year), { target: { value: '2016' } })

    expect(screen.getByText(ti.validation.allowanceAbovePrice)).toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })
    expect(upsertTradeIn).not.toHaveBeenCalled()
  })

  it('AUT-4507: invoices a standard-VAT sale with a trade-in, like a margin sale', async () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: {
        ...existingSale,
        tax_scheme_preview: 'STANDARD',
        vehicle_tax_scheme: 'STANDARD',
        trade_in_purchase: savedTradeIn,
        amount_due_preview: '7000.00',
      },
    })
    finalizeSale.mockResolvedValue({ invoice: { id: 'invoice-1' } })
    renderSalePage()

    expect(screen.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice })).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()

    openFinalizeConfirm()
    await act(async () => {
      confirmFinalize()
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(finalizeSale).toHaveBeenCalledWith({
      id: 'sale-1',
      confirmed: expect.objectContaining({ trade_in: { vin: 'TRDNB000000000001', allowance: 5000 } }),
    })
  })

  it('AUT-4507: offers the margin waiver on a margin car that has a trade-in', () => {
    asMock(vehicleStockApi.useSetVehicleSaleMarginWaiver).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: {
        ...existingSale,
        tax_scheme_preview: 'MARGIN',
        vehicle_tax_scheme: 'MARGIN',
        trade_in_purchase: savedTradeIn,
      },
    })
    renderSalePage()

    expect(screen.getByRole('button', { name: deVehicleStock.sale.waiver.apply })).toBeEnabled()
  })

  it('does not rewrite an unchanged saved trade-in when the sale is opened', async () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: { ...existingSale, trade_in_purchase: savedTradeIn, amount_due_preview: '7000.00' },
    })
    renderSalePage()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })

    expect(upsertTradeIn).not.toHaveBeenCalled()
  })

  it('AUT-4791: names the missing loan amount in form and summary instead of a rest', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: {
        ...existingSale,
        trade_in_purchase: savedTradeIn,
        amount_due_preview: null,
        trade_in_loan: { bank_amount: null, customer_share: '0.00', customer_owes: '0.00' },
      },
    })
    renderSalePage()

    expect(screen.getAllByText(ti.restUnknown)).toHaveLength(2)
  })

  it('shows a saved trade-in and removes it on request', async () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: { ...existingSale, trade_in_purchase: savedTradeIn, amount_due_preview: '7000.00' },
    })
    removeTradeIn.mockResolvedValue({ ...existingSale, trade_in_purchase: null })
    renderSalePage()

    expect(screen.getByLabelText(ti.vin)).toHaveValue('TRDNB000000000001')
    expect(screen.getAllByText(formattedCurrencyPattern(7000)).length).toBeGreaterThan(0)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ti.remove }))
    })

    expect(removeTradeIn).toHaveBeenCalledWith('sale-1')
  })

  it('saves a trade-in typed inside the autosave window before the sale is invoiced', async () => {
    upsertTradeIn.mockResolvedValue({ ...existingSale, trade_in_purchase: savedTradeIn })
    finalizeSale.mockResolvedValue({ invoice: { id: 'invoice-1' } })
    renderSalePage()

    fireEvent.change(screen.getByLabelText(ti.allowanceLabel), { target: { value: '5000' } })
    fireEvent.change(screen.getByLabelText(ti.vin), { target: { value: 'TRDNB000000000001' } })
    fireEvent.change(screen.getByLabelText(ti.make), { target: { value: 'Skoda' } })
    fireEvent.change(screen.getByLabelText(ti.model), { target: { value: 'Octavia' } })
    fireEvent.change(screen.getByLabelText(ti.year), { target: { value: '2016' } })

    openFinalizeConfirm()
    await act(async () => {
      confirmFinalize()
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(upsertTradeIn).toHaveBeenCalledTimes(1)
    expect(upsertTradeIn).toHaveBeenCalledWith({
      id: 'sale-1',
      data: expect.objectContaining({ allowance: 5000, vin: 'TRDNB000000000001' }),
    })
    expect(finalizeSale).toHaveBeenCalledWith({
      id: 'sale-1',
      confirmed: expect.objectContaining({ trade_in: { vin: 'TRDNB000000000001', allowance: 5000 } }),
    })
    expect(upsertTradeIn.mock.invocationCallOrder[0]).toBeLessThan(finalizeSale.mock.invocationCallOrder[0])
  })

  it('shows a trade-in typed seconds ago in the confirmation, before it is saved', () => {
    renderSalePage()

    fireEvent.change(screen.getByLabelText(ti.allowanceLabel), { target: { value: '5000' } })
    fireEvent.change(screen.getByLabelText(ti.vin), { target: { value: 'TRDNB000000000001' } })
    fireEvent.change(screen.getByLabelText(ti.make), { target: { value: 'Skoda' } })
    fireEvent.change(screen.getByLabelText(ti.model), { target: { value: 'Octavia' } })
    fireEvent.change(screen.getByLabelText(ti.year), { target: { value: '2016' } })
    openFinalizeConfirm()

    expect(upsertTradeIn).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Skoda Octavia')
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
  })

  it('AUT-3584: blocks issuing with the reason while the trade-in on the form is incomplete', () => {
    renderSalePage()
    const issue = screen.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice })
    expect(issue).toBeEnabled()

    fireEvent.change(screen.getByLabelText(ti.allowanceLabel), { target: { value: '5000' } })

    expect(issue).toBeDisabled()
    expect(issue).toHaveAccessibleDescription(ti.finalizeBlocked)
    fireEvent.change(screen.getByLabelText(ti.allowanceLabel), { target: { value: '' } })
    expect(issue).toBeEnabled()
    expect(screen.queryByText(ti.finalizeBlocked)).not.toBeInTheDocument()
  })

  it('AUT-3584: blocks issuing when the form of a stored trade-in is emptied', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: { ...existingSale, trade_in_purchase: savedTradeIn, amount_due_preview: '7000.00' },
    })
    renderSalePage()

    for (const label of [ti.allowanceLabel, ti.vin, ti.make, ti.model, ti.year, ti.mileage, ti.firstRegistration]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: '' } })
    }

    expect(screen.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice })).toBeDisabled()
    expect(screen.getByText(ti.finalizeBlocked)).toBeInTheDocument()
  })

  it('waits for an in-flight trade-in removal before finalizing, instead of saving the removed form', async () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: { ...existingSale, trade_in_purchase: savedTradeIn, amount_due_preview: '7000.00' },
    })
    let settleRemoval: (value: unknown) => void = () => undefined
    removeTradeIn.mockImplementationOnce(
      () => new Promise((resolve) => {
        settleRemoval = resolve
      }),
    )
    finalizeSale.mockResolvedValue({ invoice: { id: 'invoice-1' } })
    renderSalePage()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ti.remove }))
    })
    openFinalizeConfirm()
    await act(async () => {
      confirmFinalize()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(finalizeSale).not.toHaveBeenCalled()

    await act(async () => {
      settleRemoval({ ...existingSale, trade_in_purchase: null })
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(upsertTradeIn).not.toHaveBeenCalled()
    expect(removeTradeIn).toHaveBeenCalledWith('sale-1')
    expect(finalizeSale).toHaveBeenCalledWith(expect.objectContaining({ id: 'sale-1' }))
    expect(removeTradeIn.mock.invocationCallOrder[0]).toBeLessThan(finalizeSale.mock.invocationCallOrder[0])
  })

  it('stops finalize when the removal it waited for fails, so the trade-in is not invoiced unseen', async () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: { ...existingSale, trade_in_purchase: savedTradeIn, amount_due_preview: '7000.00' },
    })
    let failRemoval: (reason: unknown) => void = () => undefined
    removeTradeIn.mockImplementationOnce(
      () => new Promise((_resolve, reject) => {
        failRemoval = reject
      }),
    )
    renderSalePage()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ti.remove }))
    })
    openFinalizeConfirm()
    await act(async () => {
      confirmFinalize()
      await vi.advanceTimersByTimeAsync(0)
    })
    await act(async () => {
      failRemoval(new Error('Trade-in is locked'))
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(finalizeSale).not.toHaveBeenCalled()
    expect(upsertTradeIn).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(deVehicleStock.sale.finalizeFailed)
  })

  it('announces the save status and the validation message to assistive technology', () => {
    renderSalePage()
    const section = screen.getByRole('region', { name: ti.title })

    fireEvent.change(within(section).getByLabelText(ti.allowanceLabel), { target: { value: '13000' } })

    expect(within(section).getByRole('status')).toBeInTheDocument()
    expect(within(section).getByText(ti.validation.allowanceAbovePrice)).toHaveAttribute(
      'aria-live',
      'polite',
    )
  })

  it('marks the trade-in field behind the validation message as invalid', () => {
    renderSalePage()
    const section = screen.getByRole('region', { name: ti.title })
    const allowance = within(section).getByLabelText(ti.allowanceLabel)

    fireEvent.change(allowance, { target: { value: '13000' } })

    expectFieldErrorLinked(allowance, ti.validation.allowanceAbovePrice)
    expectFieldValid(within(section).getByLabelText(ti.vin))
  })
})

describe('VehicleSalePage Gewährleistung after invoicing', () => {
  const invoicedSale = {
    ...existingSale,
    status: 'INVOICED',
    contract_concluded_at: '2026-10-01',
    handed_over_at: '2026-10-08',
    buyer_is_consumer: true,
    gewaehrleistung_ends_on: '2028-10-08',
    presumption_ends_on: '2027-10-08',
    gewaehrleistung_status: 'ACTIVE',
    gewaehrleistung_ends_on_expired: false,
    presumption_ends_on_expired: false,
    invoice: { id: 'invoice-1', invoice_number: 'RE-2026-1001', tax_mode: 'MARGIN_SCHEME' },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: stockVehicle })
    asMock(vehicleStockApi.useCreateVehicleSale).mockReturnValue({ mutateAsync: createSale })
    asMock(vehicleStockApi.useUpdateVehicleSale).mockReturnValue({ mutateAsync: updateSale })
    asMock(vehicleStockApi.useFinalizeVehicleSale).mockReturnValue({ mutateAsync: finalizeSale })
    asMock(vehicleStockApi.useUpsertVehicleSaleTradeIn).mockReturnValue({ mutateAsync: upsertTradeIn })
    asMock(vehicleStockApi.useRemoveVehicleSaleTradeIn).mockReturnValue({ mutateAsync: removeTradeIn })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  function renderSalePage() {
    return render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('keeps the Basisfrist and Vermutungsfrist end dates and the badge on the invoiced sale', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: invoicedSale })
    renderSalePage()

    expect(screen.getByText('Basisfrist bis 08.10.2028')).toBeInTheDocument()
    expect(screen.getByText('Vermutungsfrist bis 08.10.2027')).toBeInTheDocument()
    expect(screen.getByText(formatStatusLabel('GEWAEHRLEISTUNG_ACTIVE'))).toBeInTheDocument()
  })

  it('links the invoiced sale to its finalized invoice by invoice number', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: invoicedSale })
    renderSalePage()

    expect(screen.getByRole('link', { name: 'Rechnung RE-2026-1001' })).toHaveAttribute(
      'href',
      '/sales/invoices/invoice-1',
    )
  })

  it('marks an expired Basisfrist on the invoiced sale', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: {
      ...invoicedSale,
      gewaehrleistung_ends_on: '2026-10-01',
      gewaehrleistung_status: 'EXPIRED',
      gewaehrleistung_ends_on_expired: true,
    } })
    renderSalePage()

    expect(within(screen.getByText('Basisfrist bis 01.10.2026')).getByText('Abgelaufen')).toBeInTheDocument()
  })

  it('marks an expired Vermutungsfrist on its own line while the Basisfrist still runs', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: {
      ...invoicedSale,
      presumption_ends_on: '2026-10-01',
      presumption_ends_on_expired: true,
    } })
    renderSalePage()

    expect(within(screen.getByText('Vermutungsfrist bis 01.10.2026')).getByText('Abgelaufen')).toBeInTheDocument()
    expect(screen.getByText(formatStatusLabel('GEWAEHRLEISTUNG_ACTIVE'))).toBeInTheDocument()
    expect(screen.getAllByText('Abgelaufen')).toHaveLength(1)
  })

  it('shows neither Gewährleistung dates nor an invoice link on a draft without a snapshot', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: existingSale })
    renderSalePage()

    expect(screen.queryByText(/Basisfrist bis/)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Rechnung/ })).not.toBeInTheDocument()
  })
})

describe('VehicleSalePage Gewährleistung save feedback', () => {
  const shorteningMessage = 'Für die Verkürzung ist das Datum der Erstzulassung erforderlich.'
  const shorteningCheckboxName = deVehicleStock.sale.warranty.shorteningNegotiated

  function saveError(status: number, code: string, message: string) {
    return Object.assign(new Error(message), { status, data: { statusCode: status, message, code } })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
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

  function renderSalePage() {
    return render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <EntityActionConfirmHost />
        <Routes>
          <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('does not resend an unchanged sale whose stored dates come back as timestamps', async () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: {
        ...existingSale,
        buyer_is_consumer: true,
        contract_concluded_at: '2026-10-01T00:00:00.000Z',
        handed_over_at: '2026-10-08T00:00:00.000Z',
      },
    })
    renderSalePage()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })

    expect(updateSale).not.toHaveBeenCalled()
    expect(screen.queryByText('Saving...')).not.toBeInTheDocument()
  })

  it('shows the refused shortening on the Verkürzung checkbox with the backend message', async () => {
    updateSale.mockRejectedValueOnce(
      saveError(422, 'GEWAEHRLEISTUNG_FIRST_REGISTRATION_REQUIRED', shorteningMessage),
    )
    renderSalePage()

    fireEvent.click(screen.getByRole('checkbox', { name: shorteningCheckboxName }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })

    const checkbox = screen.getByRole('checkbox', { name: shorteningCheckboxName })
    expectFieldErrorLinked(checkbox, shorteningMessage)
    expect(screen.getByRole('alert')).toHaveTextContent(shorteningMessage)
    expect(screen.getByText(deVehicleStock.sale.saveStatus.error)).toBeInTheDocument()
    expect(screen.queryByText('Saving...')).not.toBeInTheDocument()
  })

  it('clears the inline shortening error once the user changes the checkbox', async () => {
    updateSale.mockRejectedValueOnce(
      saveError(422, 'GEWAEHRLEISTUNG_FIRST_REGISTRATION_REQUIRED', shorteningMessage),
    )
    renderSalePage()

    fireEvent.click(screen.getByRole('checkbox', { name: shorteningCheckboxName }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })
    expect(screen.getByText(shorteningMessage)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: shorteningCheckboxName }))

    expect(screen.queryByText(shorteningMessage)).not.toBeInTheDocument()
    expectFieldValid(screen.getByRole('checkbox', { name: shorteningCheckboxName }))
  })

  it('clears the inline shortening error after a later save succeeds', async () => {
    updateSale.mockRejectedValueOnce(
      saveError(422, 'GEWAEHRLEISTUNG_SHORTENING_VEHICLE_TOO_NEW', 'Die Erstzulassung muss mehr als ein Jahr vor der Übergabe liegen.'),
    )
    renderSalePage()

    fireEvent.click(screen.getByRole('checkbox', { name: shorteningCheckboxName }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })
    expect(screen.getByText('Die Erstzulassung muss mehr als ein Jahr vor der Übergabe liegen.')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.warranty.note), { target: { value: 'Gebrauchtwagen' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })

    expect(screen.queryByText('Die Erstzulassung muss mehr als ein Jahr vor der Übergabe liegen.')).not.toBeInTheDocument()
    expect(screen.getByText(deVehicleStock.sale.saveStatus.saved)).toBeInTheDocument()
  })

  it('shows a shortening refusal from finalizing on the checkbox too', async () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: { ...existingSale, buyer_is_consumer: true, gewaehrleistung_shortened_negotiated: true },
    })
    finalizeSale.mockRejectedValueOnce(
      saveError(422, 'GEWAEHRLEISTUNG_FIRST_REGISTRATION_REQUIRED', shorteningMessage),
    )
    renderSalePage()

    openFinalizeConfirm()
    await act(async () => {
      confirmFinalize()
      await vi.advanceTimersByTimeAsync(0)
    })

    expectFieldErrorLinked(screen.getByRole('checkbox', { name: shorteningCheckboxName }), shorteningMessage)
    expect(toast.error).toHaveBeenCalledWith(shorteningMessage)
  })

  it('keeps other sale save failures out of the Verkürzung field', async () => {
    updateSale.mockRejectedValueOnce(
      saveError(422, 'GEWAEHRLEISTUNG_RULE_NOT_AVAILABLE', 'Für Verträge vor dem 01.01.2022 ist keine Regel hinterlegt.'),
    )
    renderSalePage()

    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.salePriceGross), { target: { value: '14500' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })

    expect(toast.error).toHaveBeenCalledWith('Für Verträge vor dem 01.01.2022 ist keine Regel hinterlegt.')
    expectFieldValid(screen.getByRole('checkbox', { name: shorteningCheckboxName }))
    expect(screen.getByText(deVehicleStock.sale.saveStatus.error)).toBeInTheDocument()
  })
})

describe('VehicleSalePage missing first registration', () => {
  const patchStock = vi.fn()
  const noRegistrationVehicle = { ...stockVehicle, first_registration_date: null }
  const hint = 'Für die Verkürzung ist das Datum der Erstzulassung erforderlich.'

  beforeEach(() => {
    vi.clearAllMocks()
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: noRegistrationVehicle })
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: { ...existingSale, buyer_is_consumer: true },
    })
    asMock(vehicleStockApi.useCreateVehicleSale).mockReturnValue({ mutateAsync: createSale })
    asMock(vehicleStockApi.useUpdateVehicleSale).mockReturnValue({ mutateAsync: updateSale })
    asMock(vehicleStockApi.useFinalizeVehicleSale).mockReturnValue({ mutateAsync: finalizeSale })
    asMock(vehicleStockApi.useUpsertVehicleSaleTradeIn).mockReturnValue({ mutateAsync: upsertTradeIn })
    asMock(vehicleStockApi.useRemoveVehicleSaleTradeIn).mockReturnValue({ mutateAsync: removeTradeIn })
    asMock(vehicleStockApi.usePatchVehicleStock).mockReturnValue({ mutateAsync: patchStock, isPending: false })
    patchStock.mockResolvedValue(undefined)
  })

  afterEach(cleanup)

  function renderSalePage() {
    return render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )
  }

  it('shows no help line and no registration field while the shortening is unchecked', () => {
    renderSalePage()

    expect(screen.queryByText(hint)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(deVehicleStock.sale.warranty.firstRegistrationLabel)).not.toBeInTheDocument()
  })

  it('offers the registration date inline once the shortening is checked and saves it on the vehicle', async () => {
    renderSalePage()

    fireEvent.click(screen.getByRole('checkbox', { name: deVehicleStock.sale.warranty.shorteningNegotiated }))
    expect(screen.getByText(hint)).toHaveClass('text-destructive')
    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.warranty.firstRegistrationLabel), {
      target: { value: '02.01.2020' },
    })
    await act(async () => {})

    expect(patchStock).toHaveBeenCalledWith({ first_registration_date: '2020-01-02' })
  })

  it('re-saves the refused sale once the registration date is stored on the vehicle', async () => {
    vi.useFakeTimers()
    try {
      updateSale.mockRejectedValueOnce(
        Object.assign(new Error(hint), {
          status: 422,
          data: { statusCode: 422, message: hint, code: 'GEWAEHRLEISTUNG_FIRST_REGISTRATION_REQUIRED' },
        }),
      )
      updateSale.mockResolvedValue(undefined)
      renderSalePage()

      fireEvent.click(screen.getByRole('checkbox', { name: deVehicleStock.sale.warranty.shorteningNegotiated }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(750)
      })
      expect(updateSale).toHaveBeenCalledTimes(1)

      fireEvent.change(screen.getByLabelText(deVehicleStock.sale.warranty.firstRegistrationLabel), {
        target: { value: '02.01.2020' },
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })

      expect(updateSale).toHaveBeenCalledTimes(2)
      expect(updateSale.mock.calls[1][0].data.gewaehrleistung_shortened_negotiated).toBe(true)
      expect(screen.getByText(deVehicleStock.sale.saveStatus.saved)).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a failed registration save', async () => {
    patchStock.mockRejectedValueOnce(new Error('nope'))
    renderSalePage()

    fireEvent.click(screen.getByRole('checkbox', { name: deVehicleStock.sale.warranty.shorteningNegotiated }))
    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.warranty.firstRegistrationLabel), {
      target: { value: '02.01.2020' },
    })
    await act(async () => {})

    expect(toast.error).toHaveBeenCalledWith(deVehicleStock.sale.warranty.firstRegistrationSaveError)
  })
})

describe('VehicleSalePage reserved vehicle', () => {
  const reservedVehicle = {
    ...stockVehicle,
    reserved_for_customer: { id: 'cust-susi', first_name: 'Susi', last_name: 'Sorglos', company_name: null },
  }

  function renderNewSale(vehicle: object = reservedVehicle) {
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: vehicle })
    return render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/new?vehicleId=vehicle-1']}>
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )
  }

  async function savePrice() {
    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.salePriceGross), { target: { value: '15000' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: undefined })
    asMock(vehicleStockApi.useCreateVehicleSale).mockReturnValue({ mutateAsync: createSale })
    asMock(vehicleStockApi.useUpdateVehicleSale).mockReturnValue({ mutateAsync: updateSale })
    asMock(vehicleStockApi.useFinalizeVehicleSale).mockReturnValue({ mutateAsync: finalizeSale })
    asMock(vehicleStockApi.useUpsertVehicleSaleTradeIn).mockReturnValue({ mutateAsync: upsertTradeIn })
    asMock(vehicleStockApi.useRemoveVehicleSaleTradeIn).mockReturnValue({ mutateAsync: removeTradeIn })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('prefills the buyer with the reserving customer and shows the reservation', async () => {
    createSale.mockResolvedValue({ id: 'sale-9' })
    renderNewSale()

    expect(screen.getByTestId('buyer')).toHaveTextContent('Susi Sorglos')
    expect(screen.getByText(deVehicleStock.sale.reservedBuyerHint.replace('{{name}}', 'Susi Sorglos'))).toBeInTheDocument()
    await savePrice()
    expect(createSale).toHaveBeenCalledWith(expect.objectContaining({ customer_id: 'cust-susi' }))
  })

  it('shows no reservation hint and no buyer for an unreserved vehicle', () => {
    renderNewSale({ ...reservedVehicle, reserved_for_customer: null })

    expect(screen.getByTestId('buyer')).toHaveTextContent('no buyer')
    expect(screen.queryByText(/Reserviert für/)).not.toBeInTheDocument()
  })

  it('names the reserving customer and the next step when another buyer is refused', async () => {
    createSale.mockRejectedValue(
      Object.assign(new Error('Vehicle is reserved for a different customer'), {
        status: 409,
        data: {
          statusCode: 409,
          code: 'VEHICLE_SALE_RESERVED_FOR_OTHER_CUSTOMER',
          message: 'Vehicle is reserved for a different customer',
          customerName: 'Susi Sorglos',
        },
      }),
    )
    renderNewSale()

    fireEvent.click(screen.getByRole('button', { name: 'Pick other buyer' }))
    expect(screen.getByTestId('buyer')).toHaveTextContent('Max Mustermann')
    await savePrice()

    expect(createSale).toHaveBeenCalledWith(expect.objectContaining({ customer_id: 'cust-max' }))
    expect(toast.error).toHaveBeenCalledWith(
      deErrors.codes.VEHICLE_SALE_RESERVED_FOR_OTHER_CUSTOMER.replace('{{customerName}}', 'Susi Sorglos'),
    )
  })
})

describe('VehicleSalePage new and demo vehicles', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: undefined })
    asMock(vehicleStockApi.useCreateVehicleSale).mockReturnValue({ mutateAsync: createSale })
    asMock(vehicleStockApi.useUpdateVehicleSale).mockReturnValue({ mutateAsync: updateSale })
    asMock(vehicleStockApi.useFinalizeVehicleSale).mockReturnValue({ mutateAsync: finalizeSale })
    asMock(vehicleStockApi.useUpsertVehicleSaleTradeIn).mockReturnValue({ mutateAsync: upsertTradeIn })
    asMock(vehicleStockApi.useRemoveVehicleSaleTradeIn).mockReturnValue({ mutateAsync: removeTradeIn })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  function renderDirectLink(inventoryRole: string) {
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: { ...stockVehicle, inventory_role: inventoryRole } })
    return render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/new?vehicleId=vehicle-1']}>
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )
  }

  it.each(['NEW', 'DEMO'])('WHEN a %s vehicle is opened by direct link THEN it can be sold with standard VAT', async (role) => {
    renderDirectLink(role)
    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.salePriceGross), { target: { value: '15000' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })

    expect(screen.getByText(deVehicleStock.sale.preview.taxMode).nextElementSibling).toHaveTextContent(
      deVehicleStock.tax.standard,
    )
  })

  it('WHEN a used vehicle is opened THEN the margin scheme applies', () => {
    renderDirectLink('USED')

    expect(screen.getByText(deVehicleStock.sale.preview.taxMode).nextElementSibling).toHaveTextContent(
      deVehicleStock.tax.margin,
    )
  })

  it('WHEN a used car has an unknown NoVA status THEN the sale shows a hint and no block', () => {
    novaState.value = { status: 'UNKNOWN' }
    renderDirectLink('USED')

    expect(screen.getByText(deVehicleStock.nova.unknownSaleHint)).toBeInTheDocument()
    novaState.value = undefined
  })

  it.each([
    ['USED', 'PAID'],
    ['NEW', 'UNKNOWN'],
  ])('WHEN a %s car has NoVA status %s THEN the sale shows no hint', (role, status) => {
    novaState.value = { status }
    renderDirectLink(role)

    expect(screen.queryByText(deVehicleStock.nova.unknownSaleHint)).not.toBeInTheDocument()
    novaState.value = undefined
  })
})

describe('VehicleSalePage listing price prefill', () => {
  const listing = { price_display: { price_gross_eur: 24990 } }

  beforeEach(() => {
    vi.clearAllMocks()
    listingState.value = null
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: undefined })
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: stockVehicle })
    asMock(vehicleStockApi.useCreateVehicleSale).mockReturnValue({ mutateAsync: createSale })
    asMock(vehicleStockApi.useUpdateVehicleSale).mockReturnValue({ mutateAsync: updateSale })
    asMock(vehicleStockApi.useFinalizeVehicleSale).mockReturnValue({ mutateAsync: finalizeSale })
    asMock(vehicleStockApi.useUpsertVehicleSaleTradeIn).mockReturnValue({ mutateAsync: upsertTradeIn })
    asMock(vehicleStockApi.useRemoveVehicleSaleTradeIn).mockReturnValue({ mutateAsync: removeTradeIn })
  })

  afterEach(cleanup)

  it('keeps a typed price when the listing arrives later', () => {
    const view = render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/new?vehicleId=vehicle-1']}>
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.salePriceGross), { target: { value: '20000' } })
    listingState.value = listing
    view.rerender(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/new?vehicleId=vehicle-1']}>
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )
    expect(screen.getByLabelText(deVehicleStock.sale.salePriceGross)).toHaveValue('20000')
  })

  it('keeps showing deviation and margin once the saved draft replaces the new route', () => {
    listingState.value = listing
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: existingSale })
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )
    const insight = screen.getByTestId('sale-price-insight')
    expect(within(insight).getByText(formattedCurrencyPattern(24990))).toBeInTheDocument()
    expect(within(insight).getByText(deVehicleStock.sale.priceInsight.discount)).toBeInTheDocument()
    expect(within(insight).getByText(formattedCurrencyPattern(2000))).toBeInTheDocument()
    expect(screen.queryByText(deVehicleStock.sale.priceInsight.fromListing)).not.toBeInTheDocument()
  })
})

describe('VehicleSalePage blocked buyer (AUT-3573)', () => {
  afterEach(() => {
    buyerRecord.value = undefined
  })

  function renderSale() {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: existingSale })
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )
    return screen.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice })
  }

  it.each(['INVOICING', 'ALL'])('WHEN the buyer is blocked with %s THEN the reason shows and invoicing is disabled', (blockLevel) => {
    buyerRecord.value = { block_level: blockLevel, block_reason: 'Offene Posten' }
    const button = renderSale()
    expect(screen.getByTestId('buyer-blocked')).toHaveTextContent('Kunde gesperrt: Offene Posten')
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(deVehicleStock.sale.buyerBlockedFinalize)
  })

  it('WHEN the block has no reason THEN the notice shows without one', () => {
    buyerRecord.value = { block_level: 'ALL', block_reason: null }
    renderSale()
    expect(screen.getByTestId('buyer-blocked').textContent).toBe(deVehicleStock.sale.buyerBlocked)
  })

  it('WHEN the buyer is not blocked THEN no notice shows and invoicing stays enabled', () => {
    buyerRecord.value = { block_level: 'NONE', block_reason: null }
    const button = renderSale()
    expect(screen.queryByTestId('buyer-blocked')).not.toBeInTheDocument()
    expect(screen.queryByText(deVehicleStock.sale.buyerBlockedFinalize)).not.toBeInTheDocument()
    expect(button).toBeEnabled()
  })
})

describe('VehicleSalePage open internal order (AUT-4551)', () => {
  afterEach(cleanup)

  it('WHEN the internal order is open THEN invoicing is disabled and the reason shows', () => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({
      data: { ...existingSale, open_internal_order: { id: 'wo-1', order_number: 'WO-1' } },
    })
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: stockVehicle })
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )
    const button = screen.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription('Interner Auftrag WO-1 ist noch offen')
  })
})

describe('VehicleSalePage contract date before the invoice (AUT-3582)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listingState.value = null
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: stockVehicle })
    asMock(vehicleStockApi.useCreateVehicleSale).mockReturnValue({ mutateAsync: createSale })
    asMock(vehicleStockApi.useUpdateVehicleSale).mockReturnValue({ mutateAsync: updateSale })
    asMock(vehicleStockApi.useFinalizeVehicleSale).mockReturnValue({ mutateAsync: finalizeSale })
    asMock(vehicleStockApi.useUpsertVehicleSaleTradeIn).mockReturnValue({ mutateAsync: upsertTradeIn })
    asMock(vehicleStockApi.useRemoveVehicleSaleTradeIn).mockReturnValue({ mutateAsync: removeTradeIn })
  })
  afterEach(cleanup)

  it.each([
    [null, true],
    ['2026-10-01T00:00:00.000Z', false],
  ])('a draft with contract date %s disables the invoice button: %s', (contractDate, blocked) => {
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: { ...existingSale, contract_concluded_at: contractDate } })
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/sale-1']}>
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )

    const button = screen.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice })
    expect(button.hasAttribute('disabled')).toBe(blocked)
    expect(screen.queryByText(deVehicleStock.sale.contractDateMissing) !== null).toBe(blocked)
    expect(screen.getByRole('textbox', { name: deVehicleStock.sale.contractDate })).toBeRequired()
  })
})

describe('VehicleSalePage second draft of a car (AUT-3581)', () => {
  const openDraft = { id: 'sale-0', sale_number: 'VS-2026-0007', status: 'DRAFT', customer: { first_name: 'Max', last_name: 'Mustermann' } }

  beforeEach(() => {
    vi.clearAllMocks()
    listingState.value = null
    vi.useFakeTimers()
    createSale.mockResolvedValue({ id: 'sale-2' })
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: undefined })
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: { ...stockVehicle, sales: [openDraft] } })
    asMock(vehicleStockApi.useCreateVehicleSale).mockReturnValue({ mutateAsync: createSale })
    asMock(vehicleStockApi.useUpdateVehicleSale).mockReturnValue({ mutateAsync: updateSale })
    asMock(vehicleStockApi.useFinalizeVehicleSale).mockReturnValue({ mutateAsync: finalizeSale })
    asMock(vehicleStockApi.useUpsertVehicleSaleTradeIn).mockReturnValue({ mutateAsync: upsertTradeIn })
    asMock(vehicleStockApi.useRemoveVehicleSaleTradeIn).mockReturnValue({ mutateAsync: removeTradeIn })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  const renderNewSale = () =>
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/sales/new?vehicleId=vehicle-1']}>
        <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
      </MemoryRouter>,
    )

  it('names the open draft with a link and creates nothing without an answer', async () => {
    renderNewSale()

    const dialog = screen.getByTestId('vehicle-sale-second-draft')
    expect(dialog).toHaveTextContent('VS-2026-0007')
    expect(dialog).toHaveTextContent('Max Mustermann')
    expect(within(dialog).getByRole('link', { name: deVehicleStock.sale.otherDraft.open })).toHaveAttribute('href', '/vehicle-stock/sales/sale-0')
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(createSale).not.toHaveBeenCalled()
  })

  it('saves a second draft with the confirmation after "create new draft"', async () => {
    renderNewSale()

    fireEvent.click(screen.getByRole('button', { name: deVehicleStock.sale.otherDraft.create }))
    expect(screen.queryByTestId('vehicle-sale-second-draft')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Pick other buyer' }))
    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.salePriceGross), { target: { value: '15000' } })
    await act(() => vi.advanceTimersByTimeAsync(1000))

    expect(createSale).toHaveBeenCalledWith(expect.objectContaining({ allow_additional_draft: true, sale_price: 15000 }))
  })
})

describe('leaving a new sale held back by an expired reservation (AUT-3596)', () => {
  const reserved = {
    ...stockVehicle,
    stock_status: 'RESERVED',
    reserved_for_customer_id: 'cust-susi',
    reserved_for_customer: { id: 'cust-susi', first_name: 'Susi', last_name: 'Sorglos', company_name: null },
    reserved_until: '2020-01-01',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: undefined })
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: reserved })
    asMock(vehicleStockApi.useCreateVehicleSale).mockReturnValue({ mutateAsync: createSale })
    asMock(vehicleStockApi.usePatchVehicleStock).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(vehicleStockApi.useUpdateVehicleSale).mockReturnValue({ mutateAsync: updateSale })
    asMock(vehicleStockApi.useFinalizeVehicleSale).mockReturnValue({ mutateAsync: finalizeSale })
    asMock(vehicleStockApi.useUpsertVehicleSaleTradeIn).mockReturnValue({ mutateAsync: upsertTradeIn })
    asMock(vehicleStockApi.useRemoveVehicleSaleTradeIn).mockReturnValue({ mutateAsync: removeTradeIn })
  })
  afterEach(cleanup)

  it('WHEN the question is cancelled and the filled sale is left THEN the leave dialog asks', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/vehicle-stock/sales/new?vehicleId=vehicle-1']}>
          <Link to="/elsewhere">Leave page</Link>
          <Routes>
            <Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} />
            <Route path="/elsewhere" element={<p>Left</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Pick other buyer' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: deVehicleStock.reservation.cancel }))
    fireEvent.change(screen.getByLabelText(deVehicleStock.sale.salePriceGross), { target: { value: '15000' } })

    fireEvent.click(screen.getByRole('link', { name: 'Leave page' }))

    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(deVehicleStock.purchase.leave.title)
    expect(dialog).toHaveTextContent('Reservierung für Susi Sorglos zuerst aufheben.')
    expect(screen.queryByText('Left')).not.toBeInTheDocument()
    expect(createSale).not.toHaveBeenCalled()
  })
})
