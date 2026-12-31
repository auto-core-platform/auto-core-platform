import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { toast } from 'sonner'
import * as requisitionApi from '@/api/parts-requisitions'
import * as vendorApi from '@/api/vendors'
import { getSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import type { PartsShortage } from '@/api/types'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import PartsShortageQueue from './PartsShortageQueue'
import type { StockTransferCreateDialog } from '@/pages/stock-transfers/StockTransferCreateDialog'

registerGermanUiForTests()

const navigateMock = vi.hoisted(() => vi.fn())
const currentRole = vi.hoisted(() => ({ value: 'ADMIN' as 'ADMIN' | 'TECH' }))
const createTransfer = vi.hoisted(() => vi.fn())
const invalidateQueries = vi.hoisted(() => vi.fn())
vi.mock('@/api/parts-requisitions', async () => {
  const actual = await vi.importActual<typeof import('@/api/parts-requisitions')>('@/api/parts-requisitions')
  return { ...actual, usePartsShortages: vi.fn(), useOrderShortages: vi.fn(), useReserveShortage: vi.fn() }
})
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(currentRole.value) }
})
vi.mock('@/api/stock-transfers', async () => ({
  ...(await vi.importActual<typeof import('@/api/stock-transfers')>('@/api/stock-transfers')),
  useCreateStockTransfer: () => ({ mutateAsync: createTransfer }),
}))
vi.mock('@tanstack/react-query', async () => ({
  ...(await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query')),
  useQueryClient: () => ({ invalidateQueries }),
}))
// The dialog has its own tests; here it matters what the queue hands to it and does with the request.
vi.mock('@/pages/stock-transfers/StockTransferCreateDialog', () => ({
  StockTransferCreateDialog: ({ prefill, notice, onCreate, onOpenChange }: Parameters<typeof StockTransferCreateDialog>[0]) => (
    <div role="dialog">
      {notice}
      <pre data-testid="prefill">{JSON.stringify(prefill)}</pre>
      <button
        type="button"
        onClick={() => {
          onCreate({ draft: { fromSiteId: '', toSiteId: '', lines: [], context: { note: '', neededBy: '', workshopOrderId: '' } }, fromSiteId: 'site-vie', toSiteId: 'site-grz', lines: [{ catalogItemId: 'cat-1', requestedQty: 2 }], workshopOrderId: 'wo-3', fromSiteName: 'Wien', toSiteName: 'Graz' })
          onOpenChange(false)
        }}
      >
        submit
      </button>
    </div>
  ),
}))
vi.mock('@/api/vendors')
// The refill list has its own tests; here only the tab matters.
vi.mock('./RefillQueue', () => ({ RefillQueue: () => <div data-testid="refill-queue" /> }))
// The parts to cancel have their own tests (features/part-cancellations).
vi.mock('@/features/part-cancellations/PartCancellationsCard', () => ({ PartCancellationsCard: () => <div data-testid="part-cancellations" /> }))
// The customer sections have their own tests (features/counter-parts).
vi.mock('@/features/counter-parts/CounterDemandSections', () => ({
  CounterDemandSection: ({ search }: { search?: string }) => <div data-testid="counter-demand">{search}</div>,
  CounterPickupSection: () => <div data-testid="counter-pickups" />,
}))
const draftOrders = vi.hoisted(() => ({ value: [] as { id: string; order_number: string; vendor_id: string }[] }))
vi.mock('@/api/purchase-orders', async () => ({
  ...(await vi.importActual<typeof import('@/api/purchase-orders')>('@/api/purchase-orders')),
  usePurchaseOrders: () => ({ data: { data: draftOrders.value } }),
}))
vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<typeof import('react-router-dom')>('react-router-dom')),
  useNavigate: () => navigateMock,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>
const text = deFinance.shortages

const brakePads: PartsShortage = {
  workshopOrderId: 'wo-3',
  workshopOrderNumber: 'WO-2026-0003',
  workshopTaskId: 'task-1',
  workshopTaskLineItemId: 'line-1',
  itemNo: 'BP-1',
  description: 'Bremsbeläge vorne',
  notFoundBin: null,
  lineQuantity: '1',
  consumedQuantity: '0',
  activeCommitment: '0',
  shortageQuantity: '1',
  siteId: 'site-1',
  vehicleMake: 'VW',
  vehicleMakeBrandId: 7,
  plate: 'W-7741UA',
  customerName: 'Erika Musterfrau',
  scheduledStartAt: '2026-12-09T08:00:00.000Z',
  catalogItemId: 'cat-1',
  suggestedUnitCost: '42.50',
  freeQuantity: '0',
  reserveLocationId: null,
  openOrderQuantity: '0',
  openOrders: [],
  catalogItemBrandId: 7,
  catalogItemBrandName: 'VW',
  catalogItemUnit: 'pcs',
  otherSiteStock: [],
  openTransfers: [],
  vendorCosts: [],
  vendorHistory: [],
  brandHasVendor: true,
  suggestedVendorIds: [],
}
const freeText: PartsShortage = {
  ...brakePads,
  workshopTaskLineItemId: 'line-2',
  itemNo: 'X-9',
  description: 'Sonderteil',
  catalogItemId: null,
}

type ListedVendor = { id: string; name: string; supportedBrands: { id: number; name: string }[] }

/** Answers like the server: `requiredBrandIds` (all of them), name search and one page (AUT-2782). */
function mockVendorList(...vendors: ListedVendor[]) {
  asMock(vendorApi.useVendors).mockImplementation(((params: DataTableQueryParams) => {
    const required = params.filters.find((filter) => filter.field === 'requiredBrandIds')?.value?.toString().split(',').map(Number) ?? []
    const rows = vendors
      .filter((vendor) => vendor.supportedBrands.length === 0 || required.every((id) => vendor.supportedBrands.some((brand) => brand.id === id)))
      .filter((vendor) => vendor.name.toLowerCase().includes((params.search ?? '').toLowerCase()))
    return { data: { data: rows.slice(0, params.pageSize), meta: { total: rows.length } }, isError: false, isPlaceholderData: false }
  }) as never)
}

const vw = [{ id: 7, name: 'VW' }]
const teileNord: ListedVendor = { id: 'v-1', name: 'Teile Nord', supportedBrands: vw }
const audiOnly: ListedVendor = { id: 'v-2', name: 'Audi only', supportedBrands: [{ id: 9, name: 'Audi' }] }
const teileSued: ListedVendor = { id: 'v-3', name: 'Teile Süd', supportedBrands: vw }

/** The checkbox of one line; a card has its own for all its lines. */
const lineBox = (itemNo = 'BP-1') => screen.getByRole('checkbox', { name: new RegExp(`^${itemNo} .*auswählen$`) })
const groupBox = () => screen.getByRole('checkbox', { name: /^Alle Positionen von/ })
/** Nothing is ticked at the start (AUT-4406): ticks every card. */
const tickAll = () => screen.getAllByRole('checkbox', { name: /^Alle Positionen von/ }).forEach((box) => fireEvent.click(box))
/** The order button; with ticked lines its label ends with their number. */
const orderButton = () => screen.getByRole('button', { name: /^Bestellen/ })

describe('PartsShortageQueue', () => {
  let mutate: ReturnType<typeof vi.fn>
  let reserveMutate: ReturnType<typeof vi.fn>

  const setShortages = (value: { data?: PartsShortage[]; isLoading?: boolean; error?: Error | null; isFetching?: boolean; isFetchedAfterMount?: boolean }) =>
    asMock(requisitionApi.usePartsShortages).mockReturnValue({
      isLoading: false,
      isFetching: false,
      isFetchedAfterMount: true,
      error: null,
      isError: Boolean(value.error),
      isLoadingError: Boolean(value.error) && !value.data,
      ...value,
    })

  /** The per-make view (AUT-1575); the vendor view has its own block below. */
  const renderPage = (entry = '/?view=make') =>
    render(
      <MemoryRouter initialEntries={[entry]}>
        <PartsShortageQueue />
      </MemoryRouter>,
    )

  beforeEach(() => {
    vi.clearAllMocks()
    currentRole.value = 'ADMIN'
    draftOrders.value = []
    mutate = vi.fn()
    asMock(requisitionApi.useOrderShortages).mockReturnValue({ mutate, isPending: false })
    reserveMutate = vi.fn()
    asMock(requisitionApi.useReserveShortage).mockReturnValue({ mutate: reserveMutate, isPending: false })
    mockVendorList(teileNord, audiOnly, teileSued)
  })
  afterEach(cleanup)

  describe('vendor choice follows the article brand (AUT-2757)', () => {
    const skodaVendor = { id: 'v-skoda', name: 'Skoda Parts Direct', supportedBrands: [{ id: 11, name: 'Skoda' }] }
    const boschVendor = { id: 'v-bosch', name: 'Bosch Dienst', supportedBrands: [{ id: 5, name: 'Bosch' }] }
    const allVendor = { id: 'v-all', name: 'Alle Marken', supportedBrands: [{ id: 5, name: 'Bosch' }, { id: 7, name: 'VW' }, { id: 11, name: 'Skoda' }] }
    const skodaBosch: PartsShortage = {
      ...brakePads,
      workshopTaskLineItemId: 'line-bosch',
      itemNo: 'BP-1020-BOS',
      vehicleMake: 'Skoda',
      vehicleMakeBrandId: 11,
      catalogItemBrandId: 5,
      catalogItemBrandName: 'Bosch',
    }
    const skodaVw: PartsShortage = {
      ...skodaBosch,
      workshopTaskLineItemId: 'line-vw',
      itemNo: 'SP-1029-VOL',
      catalogItemBrandId: 7,
      catalogItemBrandName: 'Volkswagen',
    }
    const bosch2 = { id: 'v-bosch2', name: 'Bosch Zentrale', supportedBrands: [{ id: 5, name: 'Bosch' }] }
    const all2 = { ...allVendor, id: 'v-all2', name: 'Alle Teile' }
    it('offers the Bosch vendor, not the vehicle-make vendor, for a Bosch part on a Skoda, and orders from it', async () => {
      mockVendorList(skodaVendor, boschVendor, bosch2)
      setShortages({ data: [skodaBosch] })
      renderPage()
      tickAll()
      fireEvent.click(screen.getByRole('combobox'))
      expect(within(screen.getByRole('group', { name: text.otherBrandVendors })).getByRole('option', { name: 'Skoda Parts Direct' })).toBeInTheDocument()
      fireEvent.click(await screen.findByRole('option', { name: 'Bosch Dienst' }))
      fireEvent.click(orderButton())
      expect(mutate).toHaveBeenCalledWith(
        expect.objectContaining({ vendorId: 'v-bosch' }),
        expect.any(Object),
      )
    })

    it('lists vendors that carry every selected part first, the others as other brands (AUT-4351)', async () => {
      mockVendorList(boschVendor, allVendor, all2)
      setShortages({ data: [skodaBosch, skodaVw] })
      renderPage()
      tickAll()
      fireEvent.click(screen.getByRole('combobox'))
      expect(await screen.findByRole('option', { name: 'Alle Marken' })).toBeInTheDocument()
      expect(within(screen.getByRole('group', { name: text.otherBrandVendors })).getByRole('option', { name: 'Bosch Dienst' })).toBeInTheDocument()
      expect(screen.getAllByRole('option')[0]).toHaveTextContent('Alle Marken')
    })

    it('preselects the only vendor when it has no brands, without any hint (AUT-4351)', () => {
      mockVendorList({ id: 'v-new', name: 'Neu importiert', supportedBrands: [] })
      setShortages({ data: [skodaBosch, skodaVw] })
      renderPage()
      expect(screen.getByRole('combobox', { name: deFinance.columns.vendor })).toHaveTextContent('Neu importiert')
      expect(screen.queryByTestId('no-vendor-hint')).not.toBeInTheDocument()
    })

    it('warns for a vendor of another brand and orders after the confirmation (AUT-4351)', async () => {
      mockVendorList(skodaVendor, boschVendor, bosch2)
      setShortages({ data: [skodaBosch] })
      const refusal = Object.assign(new Error('refused'), {
        status: 400,
        data: { code: 'VENDOR_BRAND_NOT_SUPPORTED', vendorName: 'Skoda Parts Direct', brandName: 'Bosch', itemNo: 'BP-1020-BOS' },
      })
      mutate.mockImplementation((input: { confirmOtherBrands?: boolean }, options: { onError: (error: Error) => void }) => {
        if (!input.confirmOtherBrands) options.onError(refusal)
      })
      renderPage()
      tickAll()
      fireEvent.click(screen.getByRole('combobox'))
      fireEvent.click(await screen.findByRole('option', { name: 'Skoda Parts Direct' }))
      fireEvent.click(orderButton())
      const dialog = screen.getByRole('alertdialog')
      expect(dialog).toHaveTextContent(deFinance.otherBrand.title)
      expect(dialog).toHaveTextContent(/Skoda Parts Direct.*Bosch.*BP-1020-BOS/)
      fireEvent.click(within(dialog).getByRole('button', { name: deFinance.otherBrand.confirm }))
      expect(mutate).toHaveBeenLastCalledWith(expect.objectContaining({ vendorId: 'v-skoda', confirmOtherBrands: true }), expect.any(Object))
    })

    it('names the parts no vendor carries, and offers a vendor again once the selection is split', () => {
      mockVendorList(boschVendor, bosch2, skodaVendor)
      setShortages({ data: [skodaBosch, { ...skodaVw, brandHasVendor: false }] })
      renderPage()
      // Nothing is ticked yet, so no part is claimed to be without a vendor.
      expect(screen.queryByTestId('no-vendor-hint')).not.toBeInTheDocument()
      tickAll()
      expect(screen.getByTestId('no-vendor-hint')).toHaveTextContent('SP-1029-VOL (Volkswagen)')
      expect(screen.getByTestId('no-vendor-hint')).not.toHaveTextContent('BP-1020-BOS')
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.reason.vendor)
      fireEvent.click(screen.getByRole('checkbox', { name: /SP-1029-VOL/ }))
      expect(screen.queryByTestId('no-vendor-hint')).not.toBeInTheDocument()
      expect(screen.getByRole('combobox')).toBeInTheDocument()
    })

    it('names every branded part when each has a vendor but none carries all', () => {
      mockVendorList(boschVendor, { id: 'v-vw', name: 'VW Dienst', supportedBrands: [{ id: 7, name: 'VW' }] })
      setShortages({ data: [skodaBosch, skodaVw] })
      renderPage()
      tickAll()
      const hint = screen.getByTestId('no-vendor-hint')
      expect(hint).toHaveTextContent('BP-1020-BOS (Bosch)')
      expect(hint).toHaveTextContent('SP-1029-VOL (Volkswagen)')
    })
  })

  it('WHEN the tab "Lager auffüllen" is chosen THEN the refill list replaces the job demand (AUT-3142)', () => {
    setShortages({ data: [brakePads] })
    renderPage()
    expect(screen.queryByTestId('refill-queue')).not.toBeInTheDocument()

    fireEvent.mouseDown(screen.getByRole('tab', { name: text.refill.tab }))

    expect(screen.getByTestId('refill-queue')).toBeInTheDocument()
    expect(screen.queryByText('WO-2026-0003', { exact: false })).not.toBeInTheDocument()
  })

  it('WHEN a link carries ?tab=refill THEN that tab is open (AUT-3142)', () => {
    setShortages({ data: [brakePads] })
    renderPage('/?tab=refill')
    expect(screen.getByTestId('refill-queue')).toBeInTheDocument()
  })

  it('WHEN a part was not found in its bin THEN the demand line says so (AUT-4108)', () => {
    setShortages({ data: [{ ...brakePads, notFoundBin: 'Fach 05' }] })
    renderPage()
    expect(screen.getByTestId('shortage-not-found')).toHaveTextContent('Nicht gefunden in Fach 05')
  })

  it('blocks ordering while a unit cost is invalid', async () => {
    setShortages({ data: [brakePads] })
    renderPage()
    tickAll()
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    fireEvent.change(screen.getByLabelText(deFinance.columns.unitCost), { target: { value: 'abc' } })
    expect(orderButton()).toBeDisabled()
  })

  describe('unit cost limits at the field (AUT-2785)', () => {
    const second: PartsShortage = { ...brakePads, workshopTaskLineItemId: 'line-7', itemNo: 'AF-1030-AUD', description: 'Luftfilter' }
    const field = (itemNo: string) => screen.getByRole('textbox', { name: `Stückkosten ${itemNo}` })
    const tickAndChooseVendor = async () => {
      tickAll()
      fireEvent.click(screen.getByRole('combobox'))
      fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    }

    it.each(['', 'abc', '-3', '100000', '99999999999'])('marks only the field holding %j and blocks the order without a call', async (value) => {
      setShortages({ data: [brakePads, second] })
      renderPage()
      await tickAndChooseVendor()
      fireEvent.change(field('AF-1030-AUD'), { target: { value } })
      expect(field('AF-1030-AUD')).toHaveAttribute('aria-invalid', 'true')
      expect(field('AF-1030-AUD')).toHaveAccessibleDescription(text.unitCostError)
      expect(field('BP-1')).not.toHaveAttribute('aria-invalid')
      const order = orderButton()
      expect(order).toBeDisabled()
      fireEvent.click(order)
      expect(mutate).not.toHaveBeenCalled()
    })

    it('marks more than 4 decimals while typing and accepts 4 (AUT-3264)', async () => {
      setShortages({ data: [brakePads, second] })
      renderPage()
      await tickAndChooseVendor()
      fireEvent.change(field('AF-1030-AUD'), { target: { value: '0,03456' } })
      expect(field('AF-1030-AUD')).toHaveAttribute('aria-invalid', 'true')
      expect(field('AF-1030-AUD')).toHaveAccessibleDescription('Höchstens 4 Nachkommastellen')
      expect(orderButton()).toBeDisabled()
      fireEvent.change(field('AF-1030-AUD'), { target: { value: '0,034' } })
      expect(field('AF-1030-AUD')).not.toHaveAttribute('aria-invalid')
    })

    it.each([['0', 0], ['99.999,99', 99999.99]])('accepts %j', async (value, unitCost) => {
      setShortages({ data: [brakePads] })
      renderPage()
      await tickAndChooseVendor()
      fireEvent.change(field('BP-1'), { target: { value } })
      expect(field('BP-1')).not.toHaveAttribute('aria-invalid')
      expect(screen.queryByTestId('field-error')).not.toBeInTheDocument()
      fireEvent.click(orderButton())
      expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ lines: [{ shortage: brakePads, unitCost }] }), expect.any(Object))
    })

    it('does not mark the field of a line that is not selected for ordering', () => {
      setShortages({ data: [brakePads] })
      renderPage()
      fireEvent.change(field('BP-1'), { target: { value: 'abc' } })
      fireEvent.click(lineBox())
      expect(field('BP-1')).toHaveAttribute('aria-invalid', 'true')
      fireEvent.click(lineBox())
      expect(field('BP-1')).not.toHaveAttribute('aria-invalid')
      expect(field('BP-1')).toHaveAttribute('aria-required', 'false')
    })
  })

  it('says "Lieferant wählen" under the disabled order button, and drops the line once a vendor is chosen', async () => {
    setShortages({ data: [brakePads] })
    renderPage()
    tickAll()
    const order = orderButton()
    expect(order).toBeDisabled()
    expect(order).not.toHaveAttribute('title')
    const reason = screen.getByTestId('disabled-reason')
    expect(reason).toHaveTextContent(text.reason.vendor)
    expect(order).toHaveAttribute('aria-describedby', reason.id)
    expect(reason.textContent?.length).toBeLessThanOrEqual(60)
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    expect(orderButton()).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
  })

  it('names the unit cost as reason when the cost is invalid', async () => {
    setShortages({ data: [brakePads] })
    renderPage()
    tickAll()
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    fireEvent.change(screen.getByLabelText(deFinance.columns.unitCost), { target: { value: 'abc' } })
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.reason.cost)
  })

  it('cannot select a line without a catalog item and offers to assign one instead of repeating a note', () => {
    setShortages({ data: [freeText] })
    renderPage()
    expect(lineBox('X-9')).toBeDisabled()
    expect(groupBox()).toBeDisabled()
    expect(groupBox()).not.toBeChecked()
    expect(screen.getByRole('button', { name: text.assign })).toBeInTheDocument()
  })

  describe('make without a linked brand (AUT-2780)', () => {
    const renault: PartsShortage = { ...brakePads, vehicleMake: 'Renault', vehicleMakeBrandId: null, catalogItemBrandId: null }

    it('shows no "unknown" claim and offers every vendor', async () => {
      setShortages({ data: [renault] })
      renderPage()
      expect(screen.getByRole('heading', { name: 'Renault' })).toBeInTheDocument()
      expect(screen.queryByText(/unbekannt/i)).not.toBeInTheDocument()
      expect(lineBox()).toBeEnabled()
      fireEvent.click(screen.getByRole('combobox'))
      expect(await screen.findByRole('option', { name: 'Teile Nord' })).toBeInTheDocument()
      expect(screen.getByRole('option', { name: 'Audi only' })).toBeInTheDocument()
    })

    it('orders the line, keeping the link to the workshop order', async () => {
      setShortages({ data: [renault] })
      renderPage()
      tickAll()
      expect(screen.getByRole('link', { name: 'WO-2026-0003' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('combobox'))
      fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
      fireEvent.click(orderButton())
      expect(mutate).toHaveBeenCalledWith(
        expect.objectContaining({ vendorId: 'v-1' }),
        expect.anything(),
      )
    })
  })

  it('names the reason directly under a disabled order button (AUT-2309)', async () => {
    setShortages({ data: [brakePads] })
    renderPage()
    tickAll()
    expect(orderButton()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.reason.vendor)
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(deFinance.columns.unitCost), { target: { value: 'abc' } })
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.reason.cost)
  })

  it('does not claim a missing vendor while the vendors are still loading', () => {
    setShortages({ data: [brakePads] })
    asMock(vendorApi.useVendors).mockReturnValue({ data: undefined, isError: false })
    renderPage()
    expect(screen.queryByText(text.noVendors)).not.toBeInTheDocument()
  })

  describe('vendor preselection and price (AUT-2782)', () => {
    const price = () => screen.getByLabelText(deFinance.columns.unitCost)
    const picker = () => screen.getByRole('combobox', { name: deFinance.columns.vendor })
    const used = (vendor: ListedVendor, lastOrderedAt: string) => ({ vendorId: vendor.id, vendorName: vendor.name, brandIds: vendor.supportedBrands.map((brand) => brand.id), lastOrderedAt })
    const known: PartsShortage = {
      ...brakePads,
      vendorCosts: [{ vendorId: 'v-1', unitCost: '39.9' }, { vendorId: 'v-3', unitCost: '37.5' }],
      vendorHistory: [used(audiOnly, '2030-03-03T00:00:00.000Z'), used(teileSued, '2030-03-02T00:00:00.000Z'), used(teileNord, '2030-03-01T00:00:00.000Z')],
    }
    const pick = async (name: string) => {
      fireEvent.click(picker())
      fireEvent.click(await screen.findByRole('option', { name }))
    }

    it('preselects the only fitting vendor, so one click orders with the article price', () => {
      mockVendorList(teileNord, audiOnly)
      setShortages({ data: [brakePads] })
      renderPage()
      // Proposed for the lines of the card, before anything is ticked.
      expect(picker()).toHaveTextContent('Teile Nord')
      expect(price()).toHaveValue('42.50')
      tickAll()
      expect(picker()).toHaveTextContent('Teile Nord')
      fireEvent.click(orderButton())
      expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'v-1' }), expect.anything())
    })

    it('preselects the fitting vendor last used for the part and suggests that vendor’s last price', () => {
      setShortages({ data: [known] })
      renderPage()
      expect(picker()).toHaveTextContent('Teile Süd')
      expect(price()).toHaveValue('37.5')
      tickAll()
      expect(picker()).toHaveTextContent('Teile Süd')
      expect(orderButton()).toBeEnabled()
    })

    it('follows the vendor with the suggested price, falls back to the article price and keeps a typed price', async () => {
      mockVendorList(teileNord, teileSued, { id: 'v-4', name: 'Teile West', supportedBrands: vw })
      setShortages({ data: [known] })
      renderPage()
      await pick('Teile Nord')
      expect(price()).toHaveValue('39.9')
      await pick('Teile West')
      expect(price()).toHaveValue('42.50')
      fireEvent.change(price(), { target: { value: '41' } })
      await pick('Teile Süd')
      expect(price()).toHaveValue('41')
    })

    it('finds the 101st vendor by searching on the server', async () => {
      const many = Array.from({ length: 101 }, (_, index) => ({ id: `v-${index}`, name: `Lieferant ${String(index + 1).padStart(3, '0')}`, supportedBrands: vw }))
      mockVendorList(...many)
      setShortages({ data: [brakePads] })
      renderPage()
      fireEvent.click(picker())
      expect(screen.queryByRole('option', { name: 'Lieferant 101' })).not.toBeInTheDocument()
      fireEvent.change(screen.getByPlaceholderText(text.vendorSearch), { target: { value: 'Lieferant 101' } })
      fireEvent.click(await screen.findByRole('option', { name: 'Lieferant 101' }))
      expect(picker()).toHaveTextContent('Lieferant 101')
      expect(asMock(vendorApi.useVendors)).toHaveBeenCalledWith(expect.objectContaining({ search: 'Lieferant 101' }))
    })

    it('says so when the search matches nothing', async () => {
      setShortages({ data: [brakePads] })
      renderPage()
      fireEvent.click(picker())
      fireEvent.change(screen.getByPlaceholderText(text.vendorSearch), { target: { value: 'xyz' } })
      expect(await screen.findByText(text.vendorNoMatch)).toBeInTheDocument()
    })

    it('says in the list that a search failed', async () => {
      setShortages({ data: [brakePads] })
      renderPage()
      fireEvent.click(picker())
      asMock(vendorApi.useVendors).mockReturnValue({ data: undefined, isError: true })
      fireEvent.change(screen.getByPlaceholderText(text.vendorSearch), { target: { value: 'Teile' } })
      expect(await screen.findByText(text.vendorLoadFailed)).toBeInTheDocument()
    })

    it('keeps the picker when a later refresh of the loaded list fails', () => {
      asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [teileNord, teileSued], meta: { total: 2 } }, isError: true })
      setShortages({ data: [brakePads] })
      renderPage()
      expect(picker()).toBeInTheDocument()
      expect(screen.queryByText(text.vendorLoadFailed)).not.toBeInTheDocument()
    })

    it('says so when there is no vendor at all', () => {
      mockVendorList()
      setShortages({ data: [{ ...brakePads, catalogItemBrandId: null }] })
      renderPage()
      expect(screen.getByTestId('no-vendor-hint')).toHaveTextContent(text.noVendors)
      expect(screen.getByRole('button', { name: text.order })).toBeDisabled()
    })

    it('says so when the vendors cannot be loaded', () => {
      asMock(vendorApi.useVendors).mockReturnValue({ data: undefined, isError: true })
      setShortages({ data: [brakePads] })
      renderPage()
      expect(screen.getByText(text.vendorLoadFailed)).toBeInTheDocument()
    })
  })

  it('keeps the row, vendor and price after a rejected order so both can be changed (AUT-2758)', async () => {
    setShortages({ data: [brakePads] })
    mutate.mockImplementationOnce((_vars, options) => options.onError(new Error('x')))
    renderPage()
    tickAll()
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    fireEvent.change(screen.getByLabelText(deFinance.columns.unitCost), { target: { value: '99999' } })
    fireEvent.click(orderButton())
    expect(toast.error).toHaveBeenCalledWith(text.orderFailed)
    expect(screen.getAllByTestId('shortage-row')).toHaveLength(1)
    expect(screen.getByLabelText(deFinance.columns.unitCost)).toHaveValue('99999')

    fireEvent.change(screen.getByLabelText(deFinance.columns.unitCost), { target: { value: '45' } })
    fireEvent.click(orderButton())
    expect(mutate).toHaveBeenLastCalledWith(
      { vendorId: 'v-1', lines: [{ shortage: brakePads, unitCost: 45 }] },
      expect.any(Object),
    )
  })

  it('keeps the rows, the vendor and the edited cost when a re-read fails (AUT-2783)', async () => {
    setShortages({ data: [brakePads] })
    const view = renderPage()
    tickAll()
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    fireEvent.change(screen.getByLabelText(deFinance.columns.unitCost), { target: { value: '45' } })

    setShortages({ data: [brakePads], error: new Error('502') })
    view.rerender(
      <MemoryRouter>
        <PartsShortageQueue />
      </MemoryRouter>,
    )

    expect(screen.queryByText(text.loadFailed)).not.toBeInTheDocument()
    expect(screen.getByTestId('shortage-row')).toBeInTheDocument()
    expect(screen.getByRole('combobox')).toHaveTextContent('Teile Nord')
    expect(screen.getByLabelText(deFinance.columns.unitCost)).toHaveValue('45')
  })

  it('shows the load error when nothing is loaded', () => {
    setShortages({ error: new Error('502') })
    renderPage()
    expect(screen.getByText(text.loadFailed)).toBeInTheDocument()
  })

  describe('free stock and open orders (AUT-2763)', () => {
    const stocked: PartsShortage = {
      ...brakePads,
      itemNo: 'SP-1029-VOL',
      description: 'Zündkerze',
      shortageQuantity: '4',
      freeQuantity: '20',
      reserveLocationId: 'bin-1',
    }
    const onOrder: PartsShortage = {
      ...brakePads,
      workshopTaskLineItemId: 'line-5',
      itemNo: 'AF-1030-AUD',
      description: 'Luftfilter',
      shortageQuantity: '2',
      openOrderQuantity: '10',
      openOrders: [{ purchaseOrderId: 'po-6', orderNumber: 'PO-2026-0006', quantity: '10' }],
    }

    it('shows free stock and the open order with a link, and still preselects the line of the order', () => {
      setShortages({ data: [onOrder] })
      renderPage('/?view=make&order=wo-3')
      const stock = screen.getByTestId('shortage-stock')
      expect(stock).toHaveTextContent('Frei 0 · Bestellt 10 (PO-2026-0006)')
      expect(screen.getByRole('link', { name: 'PO-2026-0006' })).toHaveAttribute('href', '/purchase-orders/po-6')
      expect(lineBox('AF-1030-AUD')).toBeChecked()
      expect(screen.queryByRole('button', { name: /reservieren/i })).not.toBeInTheDocument()
    })

    it('links the free quantity to the stock ledger of the article', () => {
      setShortages({ data: [stocked] })
      renderPage()
      expect(screen.getByTestId('shortage-stock')).toHaveTextContent('Frei 20')
      expect(screen.getByRole('link', { name: /Bestand von SP-1029-VOL/ })).toHaveAttribute('href', '/inventory/cat-1/ledger')
    })

    it('does not preselect a line the free stock covers and reserves it from the named bin', () => {
      setShortages({ data: [stocked] })
      renderPage('/?view=make&order=wo-3')
      expect(lineBox('SP-1029-VOL')).not.toBeChecked()
      fireEvent.click(screen.getByRole('button', { name: /SP-1029-VOL.*reservieren/ }))
      expect(reserveMutate).toHaveBeenCalledWith(
        { workshopTaskLineItemId: 'line-1', quantity: 4, locationId: 'bin-1' },
        expect.any(Object),
      )
    })

    it('reports a failed reservation with the reservation error message and keeps the line', () => {
      setShortages({ data: [stocked] })
      reserveMutate.mockImplementationOnce((_vars, options) => options.onError(new Error('x')))
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: /SP-1029-VOL.*reservieren/ }))
      expect(toast.error).toHaveBeenCalledWith(text.reserveFailed)
      expect(toast.success).not.toHaveBeenCalled()
      expect(screen.getAllByTestId('shortage-row')).toHaveLength(1)
    })

    it('reports a successful reservation with the Reserviert message', () => {
      setShortages({ data: [stocked] })
      reserveMutate.mockImplementationOnce((_vars, options) => options.onSuccess())
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: /SP-1029-VOL.*reservieren/ }))
      expect(toast.success).toHaveBeenCalledWith(text.reserved)
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('lets the user select a covered line for ordering anyway', async () => {
      setShortages({ data: [stocked] })
      renderPage()
      fireEvent.click(lineBox('SP-1029-VOL'))
      expect(lineBox('SP-1029-VOL')).toBeChecked()
      fireEvent.click(screen.getByRole('combobox'))
      fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
      expect(orderButton()).toBeEnabled()
    })

    it('blocks ordering with a reason while only covered lines are in the group', () => {
      setShortages({ data: [stocked] })
      renderPage('/?view=make&order=wo-3')
      expect(orderButton()).toBeDisabled()
    })

    it('names split stock without offering a reservation', () => {
      setShortages({ data: [{ ...stocked, freeQuantity: '5', shortageQuantity: '4', reserveLocationId: null }] })
      renderPage()
      expect(screen.getByTestId('shortage-stock')).toHaveTextContent(text.stockSplit)
      expect(screen.queryByRole('button', { name: /reservieren/i })).not.toBeInTheDocument()
    })

    it('shows no stock line for a line without catalog item', () => {
      setShortages({ data: [freeText] })
      renderPage()
      expect(screen.queryByTestId('shortage-stock')).not.toBeInTheDocument()
    })
  })

  describe('other sites and open transfers (AUT-3545)', () => {
    const inWien: PartsShortage = {
      ...brakePads,
      shortageQuantity: '2.000',
      scheduledStartAt: null,
      otherSiteStock: [{ siteId: 'site-vie', siteName: 'Wien', freeQuantity: '5' }],
    }
    const onTheWay: PartsShortage = {
      ...inWien,
      openTransfers: [{ transferId: 'tr-18', transferNumber: 'TR-2026-0018', fromSiteName: 'Wien', status: 'SHIPPED', quantity: '2' }],
    }
    const transferButton = () => screen.getByRole('button', { name: /BP-1.*aus Wien umlagern/ })

    it('shows the free stock of the other site and opens the prefilled request in one click', () => {
      setShortages({ data: [inWien] })
      renderPage()
      expect(screen.getByTestId('shortage-other-site')).toHaveTextContent('Wien: 5 frei')
      fireEvent.click(transferButton())
      expect(JSON.parse(screen.getByTestId('prefill').textContent ?? '')).toEqual({
        fromSiteId: 'site-vie',
        part: { id: 'cat-1', sku: 'BP-1', name: 'Bremsbeläge vorne', unit: 'pcs' },
        quantity: '2',
        context: { note: '', neededBy: '', workshopOrderId: 'wo-3' },
        workshopOrder: { id: 'wo-3', number: 'WO-2026-0003' },
      })
      expect(screen.queryByTestId('transfer-already-open')).not.toBeInTheDocument()
    })

    it('counts the open transfer as expected, links it and no longer preselects the line for ordering', () => {
      setShortages({ data: [onTheWay] })
      renderPage('/?view=make&order=wo-3')
      expect(screen.getByTestId('shortage-transfer')).toHaveTextContent('2 unterwegs aus Wien · TR-2026-0018')
      expect(screen.getByRole('link', { name: 'TR-2026-0018' })).toHaveAttribute('href', '/stock-transfers/tr-18')
      expect(lineBox()).not.toBeChecked()
    })

    const refetch = (view: ReturnType<typeof renderPage>, data: PartsShortage[]) => {
      setShortages({ data })
      view.rerender(
        <MemoryRouter>
          <PartsShortageQueue />
        </MemoryRouter>,
      )
    }

    it('keeps a line the user unticked unticked when the refetch brings a covering transfer', () => {
      setShortages({ data: [inWien] })
      const view = renderPage('/?view=make&order=wo-3')
      expect(lineBox()).toBeChecked()
      fireEvent.click(lineBox())
      refetch(view, [onTheWay])
      expect(screen.getByTestId('shortage-transfer')).toBeInTheDocument()
      expect(lineBox()).not.toBeChecked()
    })

    it('keeps a covered line the user ticked ticked when its transfer disappears and comes back', () => {
      setShortages({ data: [onTheWay] })
      const view = renderPage()
      fireEvent.click(lineBox())
      refetch(view, [inWien])
      expect(lineBox()).toBeChecked()
      refetch(view, [onTheWay])
      expect(lineBox()).toBeChecked()
    })

    it('hints at the open transfer when the same part is requested a second time', () => {
      setShortages({ data: [onTheWay] })
      renderPage()
      fireEvent.click(transferButton())
      const hint = screen.getByTestId('transfer-already-open')
      expect(hint).toHaveTextContent(text.transferAlreadyOpen)
      expect(hint).toHaveTextContent('TR-2026-0018')
    })

    it('shows neither stock of other sites nor transfers when there are none', () => {
      setShortages({ data: [brakePads] })
      renderPage()
      expect(screen.queryByTestId('shortage-other-site')).not.toBeInTheDocument()
      expect(screen.queryByTestId('shortage-transfer')).not.toBeInTheDocument()
    })

    it('sends the request with the workshop order, stays on the queue and reloads it', async () => {
      createTransfer.mockResolvedValue({ transferNumber: 'TR-2026-0031' })
      setShortages({ data: [inWien] })
      renderPage()
      fireEvent.click(transferButton())
      fireEvent.click(screen.getByRole('button', { name: 'submit' }))
      await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith('Umlagerung TR-2026-0031 angefordert'))
      expect(createTransfer).toHaveBeenCalledWith(expect.objectContaining({ fromSiteId: 'site-vie', toSiteId: 'site-grz', workshopOrderId: 'wo-3' }))
      expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['parts-requisitions', 'shortages'] })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(navigateMock).not.toHaveBeenCalled()
    })

    it('reports a refused request with the transfer error message', async () => {
      createTransfer.mockRejectedValue(new Error('x'))
      setShortages({ data: [inWien] })
      renderPage()
      fireEvent.click(transferButton())
      fireEvent.click(screen.getByRole('button', { name: 'submit' }))
      await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith(text.transferFailed))
      expect(toast.success).not.toHaveBeenCalled()
    })

    it('offers no transfer button to a mechanic profile', () => {
      currentRole.value = 'TECH'
      setShortages({ data: [inWien] })
      renderPage()
      expect(screen.getByTestId('shortage-other-site')).toHaveTextContent('Wien: 5 frei')
      expect(screen.queryByRole('button', { name: /umlagern/ })).not.toBeInTheDocument()
    })
  })

  describe('by vendor (AUT-2781)', () => {
    const audiLine: PartsShortage = {
      ...brakePads,
      workshopTaskLineItemId: 'line-audi',
      workshopOrderId: 'wo-4',
      workshopOrderNumber: 'WO-2026-0004',
      vehicleMake: 'Audi',
      vehicleMakeBrandId: 9,
      plate: 'W-9000A',
    }

    it('is the default and orders the lines of two makes in one request', () => {
      setShortages({ data: [brakePads, audiLine] })
      renderPage('/')
      tickAll()
      expect(screen.getByRole('radio', { name: text.byVendor })).toBeChecked()
      expect(screen.getAllByTestId('shortage-group')).toHaveLength(1)
      expect(screen.getByRole('heading', { name: 'Teile Nord' })).toBeInTheDocument()
      fireEvent.click(orderButton())
      expect(mutate).toHaveBeenCalledTimes(1)
      expect(mutate).toHaveBeenCalledWith(
        { vendorId: 'v-1', lines: [{ shortage: brakePads, unitCost: 42.5 }, { shortage: audiLine, unitCost: 42.5 }] },
        expect.any(Object),
      )
    })

    it('switches to one card per make and back', () => {
      setShortages({ data: [brakePads, audiLine] })
      renderPage('/')
      fireEvent.click(screen.getByRole('radio', { name: text.byMake }))
      expect(screen.getAllByTestId('shortage-group')).toHaveLength(2)
      fireEvent.click(screen.getByRole('radio', { name: text.byVendor }))
      expect(screen.getAllByTestId('shortage-group')).toHaveLength(1)
    })

    it('offers the open draft of the vendor and appends to it', async () => {
      draftOrders.value = [
        { id: 'po-7', order_number: 'PO-2026-0007', vendor_id: 'v-1' },
        { id: 'po-8', order_number: 'PO-2026-0008', vendor_id: 'v-2' },
      ]
      mutate.mockImplementationOnce((_vars, options) => options.onSuccess({ id: 'po-7', order_number: 'PO-2026-0007' }))
      setShortages({ data: [brakePads] })
      renderPage('/')
      tickAll()
      fireEvent.click(screen.getByRole('combobox', { name: text.draftLabel }))
      expect(screen.queryByRole('option', { name: /PO-2026-0008/ })).not.toBeInTheDocument()
      fireEvent.click(await screen.findByRole('option', { name: 'PO-2026-0007 ergänzen' }))
      fireEvent.click(screen.getByRole('button', { name: `${text.appendDraft} (1)` }))
      expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'v-1', purchaseOrderId: 'po-7' }), expect.any(Object))
      expect(toast.success).toHaveBeenCalledWith('Bestellung PO-2026-0007 ergänzt')
      expect(navigateMock).toHaveBeenCalledWith('/purchase-orders/po-7')
    })

    it('offers the order of a ready card in Cmd+K and appends to the chosen draft (ADR-0036)', async () => {
      draftOrders.value = [{ id: 'po-7', order_number: 'PO-2026-0007', vendor_id: 'v-1' }]
      setShortages({ data: [{ ...brakePads, suggestedVendorIds: ['v-1'] }, freeText] })
      renderPage('/')
      const orderChildren = () => getSelectionPaletteSection()?.items.find((entry) => entry.id === 'partsShortage.order')?.children ?? []
      expect(orderChildren()).toEqual([])
      tickAll()
      // The card without a vendor is not ready, so only one order is offered.
      expect(orderChildren().map((entry) => entry.label)).toEqual([`${text.order} (1): Teile Nord`])

      fireEvent.click(screen.getByRole('combobox', { name: text.draftLabel }))
      fireEvent.click(await screen.findByRole('option', { name: 'PO-2026-0007 ergänzen' }))
      expect(orderChildren().map((entry) => entry.label)).toEqual([`${text.appendDraft} (1): Teile Nord`])
      act(() => orderChildren()[0]!.onSelect?.())
      expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'v-1', purchaseOrderId: 'po-7' }), expect.any(Object))
    })

    it('offers no draft choice without an open draft of that vendor', () => {
      draftOrders.value = [{ id: 'po-8', order_number: 'PO-2026-0008', vendor_id: 'v-2' }]
      setShortages({ data: [brakePads] })
      renderPage('/')
      expect(screen.queryByRole('combobox', { name: text.draftLabel })).not.toBeInTheDocument()
    })

    it('moves the selected lines to the chosen vendor, so both cards can become one', async () => {
      asMock(vendorApi.useVendors).mockReturnValue({
        isSuccess: true,
        data: { data: [{ id: 'v-1', name: 'Teile Nord', supportedBrands: [{ id: 7, name: 'VW' }] }, { id: 'v-3', name: 'Teile Süd', supportedBrands: [{ id: 7, name: 'VW' }] }] },
      })
      setShortages({ data: [{ ...brakePads, suggestedVendorIds: ['v-1'] }, { ...audiLine, suggestedVendorIds: ['v-3'] }] })
      renderPage('/')
      expect(screen.getAllByTestId('shortage-group')).toHaveLength(2)
      fireEvent.click(screen.getAllByRole('combobox', { name: deFinance.columns.vendor })[1]!)
      fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
      expect(screen.getAllByTestId('shortage-group')).toHaveLength(1)
      expect(screen.getAllByTestId('shortage-row')).toHaveLength(2)
    })

    it('lists lines without a proposal in their own card with a reason', () => {
      setShortages({ data: [freeText] })
      renderPage('/')
      expect(screen.getByRole('heading', { name: text.noVendorGroup })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: text.order })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.reason.vendor)
    })

    it('keeps the card and names the error when appending is refused', () => {
      mutate.mockImplementationOnce((_vars, options) => options.onError(new Error('x')))
      setShortages({ data: [brakePads] })
      renderPage('/')
      tickAll()
      fireEvent.click(orderButton())
      expect(toast.error).toHaveBeenCalledWith(text.orderFailed)
      expect(screen.getAllByTestId('shortage-row')).toHaveLength(1)
    })
  })

  describe('selection and filter (AUT-4406)', () => {
    const airFilter: PartsShortage = { ...brakePads, workshopTaskLineItemId: 'line-air', itemNo: 'LF-2', description: 'Luftfilter' }
    const covered: PartsShortage = { ...brakePads, workshopTaskLineItemId: 'line-covered', itemNo: 'ZK-3', description: 'Zündkerze', freeQuantity: '5' }
    const oilFilter: PartsShortage = {
      ...brakePads,
      workshopTaskLineItemId: 'line-oil',
      workshopOrderId: 'wo-4',
      workshopOrderNumber: 'WO-2026-0004',
      customerName: 'Autohaus Süd GmbH',
      plate: 'G-123AB',
      itemNo: 'OF-7',
      description: 'Ölfilter',
    }
    function Location() {
      return <span data-testid="location">{useLocation().search}</span>
    }
    const open = (entry: string, ...data: PartsShortage[]) => {
      setShortages({ data })
      render(
        <MemoryRouter initialEntries={[entry]}>
          <PartsShortageQueue />
          <Location />
        </MemoryRouter>,
      )
    }
    const params = () => Object.fromEntries(new URLSearchParams(screen.getByTestId('location').textContent ?? ''))
    const search = (value: string) => {
      vi.useFakeTimers()
      fireEvent.change(screen.getByRole('searchbox', { name: text.filter.search }), { target: { value } })
      act(() => {
        vi.advanceTimersByTime(300)
      })
      vi.useRealTimers()
    }
    const rows = () => screen.queryAllByTestId('shortage-row')

    it('WHEN opened from the menu THEN nothing is ticked and the button says what to do', () => {
      open('/', brakePads, oilFilter)
      for (const box of screen.getAllByRole('checkbox')) expect(box).not.toBeChecked()
      expect(screen.getByRole('button', { name: text.order })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.reason.lines)
    })

    it('WHEN opened from an order THEN only its lines show, ticked unless covered, and only they are ordered', () => {
      open('/?order=wo-3', brakePads, airFilter, covered, oilFilter)
      expect(rows()).toHaveLength(3)
      expect(screen.getByText('Nur Auftrag WO-2026-0003')).toBeInTheDocument()
      expect(lineBox()).toBeChecked()
      expect(lineBox('LF-2')).toBeChecked()
      expect(lineBox('ZK-3')).not.toBeChecked()
      fireEvent.click(screen.getByRole('button', { name: 'Bestellen (2)' }))
      expect(mutate).toHaveBeenCalledTimes(1)
      expect(mutate).toHaveBeenCalledWith(
        { vendorId: 'v-1', lines: [{ shortage: brakePads, unitCost: 42.5 }, { shortage: airFilter, unitCost: 42.5 }] },
        expect.any(Object),
      )
    })

    it('WHEN "Alle Aufträge" is chosen THEN every order shows, nothing is ticked, and view and search stay', () => {
      open('/?view=make&order=wo-3&q=WO-2026', brakePads, oilFilter)
      expect(rows()).toHaveLength(1)
      fireEvent.click(screen.getByRole('link', { name: text.filter.allOrders }))
      expect(params()).toEqual({ view: 'make', q: 'WO-2026' })
      expect(rows()).toHaveLength(2)
      for (const box of screen.getAllByRole('checkbox')) expect(box).not.toBeChecked()
      expect(screen.queryByTestId('parts-demand-order')).not.toBeInTheDocument()
    })

    it('WHEN the grouping changes THEN the order and the search stay', () => {
      open('/?order=wo-3&q=BP', brakePads, oilFilter)
      fireEvent.click(screen.getByRole('radio', { name: text.byMake }))
      expect(params()).toEqual({ order: 'wo-3', q: 'BP', view: 'make' })
    })

    it('WHEN the checkbox of the card is used THEN it ticks all lines, also covered ones, and unticks all', () => {
      open('/', brakePads, covered, oilFilter)
      fireEvent.click(lineBox())
      expect(groupBox()).toBePartiallyChecked()
      expect(orderButton()).toHaveTextContent('Bestellen (1)')

      fireEvent.click(groupBox())
      expect(groupBox()).toBeChecked()
      for (const itemNo of ['BP-1', 'ZK-3', 'OF-7']) expect(lineBox(itemNo)).toBeChecked()
      expect(orderButton()).toHaveTextContent('Bestellen (3)')

      fireEvent.click(groupBox())
      expect(groupBox()).not.toBeChecked()
      for (const itemNo of ['BP-1', 'ZK-3', 'OF-7']) expect(lineBox(itemNo)).not.toBeChecked()
      expect(orderButton()).toBeDisabled()
    })

    it('WHEN a search hides ticked lines THEN only the visible ones are ordered, and the hidden ticks come back', () => {
      open('/', brakePads, oilFilter)
      tickAll()
      expect(orderButton()).toHaveTextContent('Bestellen (2)')

      search('Ölfilter')
      expect(rows()).toHaveLength(1)
      expect(orderButton()).toHaveTextContent('Bestellen (1)')
      const orders = getSelectionPaletteSection()?.items.find((entry) => entry.id === 'partsShortage.order')?.children
      expect(orders?.map((entry) => entry.label)).toEqual(['Bestellen (1): Teile Nord'])
      fireEvent.click(orderButton())
      expect(mutate).toHaveBeenCalledWith({ vendorId: 'v-1', lines: [{ shortage: oilFilter, unitCost: 42.5 }] }, expect.any(Object))

      search('gibt es nicht')
      expect(rows()).toHaveLength(0)
      search('')
      expect(params()).toEqual({})
      expect(lineBox()).toBeChecked()
      expect(orderButton()).toHaveTextContent('Bestellen (2)')
    })

    it('WHEN a search hides a card THEN its chosen draft is still chosen afterwards', async () => {
      draftOrders.value = [{ id: 'po-7', order_number: 'PO-2026-0007', vendor_id: 'v-1' }]
      open('/', brakePads)
      tickAll()
      fireEvent.click(screen.getByRole('combobox', { name: text.draftLabel }))
      fireEvent.click(await screen.findByRole('option', { name: 'PO-2026-0007 ergänzen' }))

      search('gibt es nicht')
      expect(rows()).toHaveLength(0)
      search('')
      fireEvent.click(screen.getByRole('button', { name: 'Entwurf ergänzen (1)' }))
      expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'v-1', purchaseOrderId: 'po-7' }), expect.any(Object))
    })

    it('WHEN a search hides the card while its order is sent THEN the answer still shows and no second order starts', () => {
      const setPending = (isPending: boolean) => asMock(requisitionApi.useOrderShortages).mockReturnValue({ mutate, isPending })
      const sent: { onError?: (error: Error) => void } = {}
      mutate.mockImplementation((_input: unknown, options: { onError: (error: Error) => void }) => {
        sent.onError = options.onError
        setPending(true)
      })
      open('/', brakePads, { ...oilFilter, catalogItemBrandId: 9, catalogItemBrandName: 'Audi' })
      fireEvent.click(lineBox())
      fireEvent.click(screen.getByRole('button', { name: 'Bestellen (1)' }))

      search('Ölfilter')
      expect(lineBox('OF-7')).toBeInTheDocument()
      expect(rows()).toHaveLength(1)
      expect(orderButton()).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.reason.sending)
      search('BP-1')
      expect(orderButton()).toHaveAttribute('aria-busy', 'true')
      expect(orderButton()).toBeDisabled()

      search('gibt es nicht')
      setPending(false)
      act(() =>
        sent.onError?.(
          Object.assign(new Error('refused'), {
            status: 400,
            data: { code: 'VENDOR_BRAND_NOT_SUPPORTED', vendorName: 'Teile Nord', brandName: 'VW', itemNo: 'BP-1' },
          }),
        ),
      )
      fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: deFinance.otherBrand.confirm }))
      expect(mutate).toHaveBeenCalledTimes(2)
      expect(mutate).toHaveBeenLastCalledWith(
        { vendorId: 'v-1', lines: [{ shortage: brakePads, unitCost: 42.5 }], confirmOtherBrands: true },
        expect.any(Object),
      )
    })

    it('WHEN the page opens THEN the list is read again, not taken from the cache of the menu badge', () => {
      open('/?order=wo-3', brakePads)
      expect(requisitionApi.usePartsShortages).toHaveBeenCalledWith(true, undefined, 'always')
    })

    it('WHEN the cached list does not name the order THEN nothing is claimed until the fresh list is there', () => {
      setShortages({ data: [oilFilter], isFetching: true, isFetchedAfterMount: false })
      renderPage('/?order=wo-3')
      expect(screen.queryByText(text.filter.orderEmpty)).not.toBeInTheDocument()
      expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true')
      cleanup()

      setShortages({ data: [oilFilter], error: new Error('502') })
      renderPage('/?order=wo-3')
      expect(screen.queryByText(text.filter.orderEmpty)).not.toBeInTheDocument()
      expect(screen.getByText(text.loadFailed)).toBeInTheDocument()
      cleanup()

      // Later polls of the list must not bring the loading state back.
      setShortages({ data: [oilFilter], isFetching: true })
      renderPage('/?order=wo-3')
      expect(screen.getByText(text.filter.orderEmpty)).toBeInTheDocument()
    })

    it('WHEN the card is ticked during a search THEN the hidden lines stay unticked', () => {
      open('/?q=OF-7', brakePads, oilFilter)
      fireEvent.click(groupBox())
      search('')
      expect(lineBox('OF-7')).toBeChecked()
      expect(lineBox()).not.toBeChecked()
    })

    it.each([
      ['order number', 'WO-2026-0004'],
      ['customer', 'autohaus süd'],
      ['plate', 'g123ab'],
      ['part number', 'OF7'],
      ['part name', 'ölfil'],
    ])('finds a line by %s', (_criterion, query) => {
      open(`/?q=${encodeURIComponent(query)}`, brakePads, oilFilter)
      expect(rows()).toHaveLength(1)
      expect(rows()[0]).toHaveTextContent('OF-7 Ölfilter')
    })

    it.each([
      ['a search without a match', '/?q=xyz', [brakePads], text.filter.noMatch],
      ['a search without a match in the order', '/?order=wo-3&q=OF-7', [brakePads, oilFilter], text.filter.noMatch],
      ['an order without missing parts', '/?order=wo-9', [brakePads], text.filter.orderEmpty],
      ['an order while nothing is missing at all', '/?order=wo-9', [], text.filter.orderEmpty],
      ['no demand', '/', [], text.empty],
    ])('says why no line shows: %s', (_case, entry, data, message) => {
      open(entry, ...data)
      expect(screen.getByText(message)).toBeInTheDocument()
      expect(rows()).toHaveLength(0)
      expect(screen.queryByRole('radio', { name: text.byVendor })).not.toBeInTheDocument()
    })

    it('names the filter without a number while the order has no line', () => {
      open('/?order=wo-9', brakePads)
      expect(screen.getByText(text.filter.onlyThisOrder)).toBeInTheDocument()
    })

    it('keeps the vendor of a card while a search hides the lines it was proposed for', () => {
      mockVendorList(teileNord, audiOnly)
      // A part without a brand joins the vendor of the other lines.
      open('/', brakePads, { ...oilFilter, catalogItemBrandId: null, catalogItemBrandName: null })
      expect(screen.getByRole('heading', { name: 'Teile Nord' })).toBeInTheDocument()
      search('OF-7')
      expect(rows()).toHaveLength(1)
      expect(screen.getByRole('heading', { name: 'Teile Nord' })).toBeInTheDocument()
    })

    it('shows the sections of other business only without an order, and hands them the search', () => {
      open('/?q=OF-7', brakePads)
      expect(screen.getByTestId('part-cancellations')).toBeInTheDocument()
      expect(screen.getByTestId('counter-pickups')).toBeInTheDocument()
      expect(screen.getByTestId('counter-demand')).toHaveTextContent('OF-7')
      cleanup()

      open('/?order=wo-3', brakePads)
      for (const section of ['part-cancellations', 'counter-pickups', 'counter-demand']) expect(screen.queryByTestId(section)).not.toBeInTheDocument()
    })

    it('shows the customer between order number and plate, and nothing when there is none', () => {
      open('/', brakePads, { ...oilFilter, customerName: null })
      expect(rows()[0]).toHaveTextContent('WO-2026-0003 · Erika Musterfrau · W-7741UA')
      expect(rows()[1]).toHaveTextContent('WO-2026-0004 · G-123AB')
    })
  })
})
