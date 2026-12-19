import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { toast } from 'sonner'
import * as requisitionApi from '@/api/parts-requisitions'
import * as vendorApi from '@/api/vendors'
import type { PartsRequisition, PartsShortage } from '@/api/types'
import { PENDING_REQUISITIONS_STORAGE_KEY } from './pending-requisitions'
import PartsShortageQueue from './PartsShortageQueue'

registerGermanUiForTests()

const navigateMock = vi.hoisted(() => vi.fn())
vi.mock('@/api/parts-requisitions', async () => {
  const actual = await vi.importActual<typeof import('@/api/parts-requisitions')>('@/api/parts-requisitions')
  return { ...actual, usePartsShortages: vi.fn(), useOrderShortages: vi.fn(), useReserveShortage: vi.fn() }
})
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/api/vendors')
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
  lineQuantity: '1',
  consumedQuantity: '0',
  activeCommitment: '0',
  shortageQuantity: '1',
  siteId: 'site-1',
  vehicleMake: 'VW',
  vehicleMakeBrandId: 7,
  plate: 'W-7741UA',
  scheduledStartAt: '2026-12-09T08:00:00.000Z',
  catalogItemId: 'cat-1',
  suggestedUnitCost: '42.50',
  freeQuantity: '0',
  reserveLocationId: null,
  openOrderQuantity: '0',
  openOrders: [],
  catalogItemBrandId: 7,
  catalogItemBrandName: 'VW',
}
const freeText: PartsShortage = {
  ...brakePads,
  workshopTaskLineItemId: 'line-2',
  itemNo: 'X-9',
  description: 'Sonderteil',
  catalogItemId: null,
}

describe('PartsShortageQueue', () => {
  let mutate: ReturnType<typeof vi.fn>
  let reserveMutate: ReturnType<typeof vi.fn>

  const setShortages = (value: { data?: PartsShortage[]; isLoading?: boolean; error?: Error | null }) =>
    asMock(requisitionApi.usePartsShortages).mockReturnValue({ isLoading: false, error: null, ...value })

  const renderPage = () =>
    render(
      <MemoryRouter>
        <PartsShortageQueue />
      </MemoryRouter>,
    )

  beforeEach(() => {
    vi.clearAllMocks()
    window.sessionStorage.clear()
    mutate = vi.fn()
    asMock(requisitionApi.useOrderShortages).mockReturnValue({ mutate, isPending: false })
    reserveMutate = vi.fn()
    asMock(requisitionApi.useReserveShortage).mockReturnValue({ mutate: reserveMutate, isPending: false })
    asMock(vendorApi.useVendors).mockReturnValue({
      isSuccess: true,
      data: { data: [{ id: 'v-1', name: 'Teile Nord', supportedBrands: [{ id: 7, name: 'VW' }] }, { id: 'v-2', name: 'Audi only', supportedBrands: [{ id: 9, name: 'Audi' }] }] },
    })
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
    const setVendors = (...vendors: unknown[]) =>
      asMock(vendorApi.useVendors).mockReturnValue({ isSuccess: true, data: { data: vendors } })

    it('offers the Bosch vendor, not the vehicle-make vendor, for a Bosch part on a Skoda, and orders for the make sheet', async () => {
      setVendors(skodaVendor, boschVendor)
      setShortages({ data: [skodaBosch] })
      renderPage()
      fireEvent.click(screen.getByRole('combobox'))
      expect(screen.queryByRole('option', { name: 'Skoda Parts Direct' })).not.toBeInTheDocument()
      fireEvent.click(await screen.findByRole('option', { name: 'Bosch Dienst' }))
      fireEvent.click(screen.getByRole('button', { name: text.order }))
      expect(mutate).toHaveBeenCalledWith(
        expect.objectContaining({ vehicleMakeBrandId: 11, vendorId: 'v-bosch' }),
        expect.any(Object),
      )
    })

    it('offers only vendors that carry every selected part', async () => {
      setVendors(boschVendor, allVendor)
      setShortages({ data: [skodaBosch, skodaVw] })
      renderPage()
      fireEvent.click(screen.getByRole('combobox'))
      expect(await screen.findByRole('option', { name: 'Alle Marken' })).toBeInTheDocument()
      expect(screen.queryByRole('option', { name: 'Bosch Dienst' })).not.toBeInTheDocument()
    })

    it('names the parts no vendor carries, and offers a vendor again once the selection is split', () => {
      setVendors(boschVendor, skodaVendor)
      setShortages({ data: [skodaBosch, skodaVw] })
      renderPage()
      expect(screen.getByTestId('no-vendor-hint')).toHaveTextContent('SP-1029-VOL (Volkswagen)')
      expect(screen.getByTestId('no-vendor-hint')).not.toHaveTextContent('BP-1020-BOS')
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.reason.noFit)
      fireEvent.click(screen.getByRole('checkbox', { name: /SP-1029-VOL/ }))
      expect(screen.queryByTestId('no-vendor-hint')).not.toBeInTheDocument()
      expect(screen.getByRole('combobox')).toBeInTheDocument()
    })

    it('names every branded part when each has a vendor but none carries all', () => {
      setVendors(boschVendor, { id: 'v-vw', name: 'VW Dienst', supportedBrands: [{ id: 7, name: 'VW' }] })
      setShortages({ data: [skodaBosch, skodaVw] })
      renderPage()
      const hint = screen.getByTestId('no-vendor-hint')
      expect(hint).toHaveTextContent('BP-1020-BOS (Bosch)')
      expect(hint).toHaveTextContent('SP-1029-VOL (Volkswagen)')
    })
  })

  it('blocks ordering while a unit cost is invalid', async () => {
    setShortages({ data: [brakePads] })
    renderPage()
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    fireEvent.change(screen.getByLabelText(deFinance.columns.unitCost), { target: { value: 'abc' } })
    expect(screen.getByRole('button', { name: text.order })).toBeDisabled()
  })

  it('says "Lieferant wählen" under the disabled order button, and drops the line once a vendor is chosen', async () => {
    setShortages({ data: [brakePads] })
    renderPage()
    const order = screen.getByRole('button', { name: text.order })
    expect(order).toBeDisabled()
    expect(order).not.toHaveAttribute('title')
    const reason = screen.getByTestId('disabled-reason')
    expect(reason).toHaveTextContent(text.reason.vendor)
    expect(order).toHaveAttribute('aria-describedby', reason.id)
    expect(reason.textContent?.length).toBeLessThanOrEqual(60)
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    expect(screen.getByRole('button', { name: text.order })).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
  })

  it('names the unit cost as reason when the cost is invalid', async () => {
    setShortages({ data: [brakePads] })
    renderPage()
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    fireEvent.change(screen.getByLabelText(deFinance.columns.unitCost), { target: { value: 'abc' } })
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.reason.cost)
  })

  it('cannot select a line without a catalog item and offers to assign one instead of repeating a note', () => {
    setShortages({ data: [freeText] })
    renderPage()
    expect(screen.getByRole('checkbox')).toBeDisabled()
    expect(screen.getByRole('button', { name: text.assign })).toBeInTheDocument()
  })

  describe('make without a linked brand (AUT-2780)', () => {
    const renault: PartsShortage = { ...brakePads, vehicleMake: 'Renault', vehicleMakeBrandId: null, catalogItemBrandId: null }

    it('shows no "unknown" claim and offers every vendor', async () => {
      setShortages({ data: [renault] })
      renderPage()
      expect(screen.getByRole('heading', { name: 'Renault' })).toBeInTheDocument()
      expect(screen.queryByText(/unbekannt/i)).not.toBeInTheDocument()
      expect(screen.getByRole('checkbox')).toBeEnabled()
      fireEvent.click(screen.getByRole('combobox'))
      expect(await screen.findByRole('option', { name: 'Teile Nord' })).toBeInTheDocument()
      expect(screen.getByRole('option', { name: 'Audi only' })).toBeInTheDocument()
    })

    it('orders without a brand id, keeping the link to the workshop order', async () => {
      setShortages({ data: [renault] })
      renderPage()
      expect(screen.getByRole('link', { name: 'WO-2026-0003' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('combobox'))
      fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
      fireEvent.click(screen.getByRole('button', { name: text.order }))
      expect(mutate).toHaveBeenCalledWith(
        expect.objectContaining({ vehicleMakeBrandId: null, vendorId: 'v-1' }),
        expect.anything(),
      )
    })
  })

  it('names the reason directly under a disabled order button (AUT-2309)', async () => {
    setShortages({ data: [brakePads] })
    renderPage()
    expect(screen.getByRole('button', { name: text.order })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.reason.vendor)
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(deFinance.columns.unitCost), { target: { value: 'abc' } })
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.reason.cost)
  })

  it('does not claim a missing vendor while the vendors are still loading', () => {
    setShortages({ data: [brakePads] })
    asMock(vendorApi.useVendors).mockReturnValue({ data: undefined, isSuccess: false })
    renderPage()
    expect(screen.queryByText(text.noVendors)).not.toBeInTheDocument()
  })

  it('keeps a raised requisition orderable after the queue refetched without its lines, with the stored costs', async () => {
    const sheet = {
      id: 'req-1',
      lines: [
        { id: 'l1', reservationId: 'res-1', workshopTaskLineItemId: 'line-1', itemNo: 'BP-1', description: 'Bremsbeläge', workshopOrderNumber: 'WO-2026-0003', quantity: '1' },
      ],
    } as unknown as PartsRequisition
    setShortages({ data: [brakePads] })
    mutate.mockImplementationOnce((_vars, options) =>
      options.onError(new requisitionApi.RequisitionOrderError('x', sheet, { 'line-1': 42.5 })),
    )
    const view = renderPage()
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    fireEvent.click(screen.getByRole('button', { name: text.order }))
    expect(toast.error).toHaveBeenCalledWith(text.orderFailed)

    // The requisition's slices now count as reserved: the queue no longer lists the line.
    setShortages({ data: [] })
    view.rerender(
      <MemoryRouter>
        <PartsShortageQueue />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('pending-requisition')).toHaveTextContent('BP-1 Bremsbeläge · WO-2026-0003')
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    fireEvent.click(screen.getByRole('button', { name: text.order }))
    expect(mutate).toHaveBeenLastCalledWith(
      { vehicleMakeBrandId: 7, vendorId: 'v-1', pending: { requisition: sheet, unitCostByLine: { 'line-1': 42.5 } } },
      expect.any(Object),
    )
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

    it('shows free stock and the open order with a link, and keeps the line selected for ordering', () => {
      setShortages({ data: [onOrder] })
      renderPage()
      const stock = screen.getByTestId('shortage-stock')
      expect(stock).toHaveTextContent('Frei 0 · Bestellt 10 (PO-2026-0006)')
      expect(screen.getByRole('link', { name: 'PO-2026-0006' })).toHaveAttribute('href', '/purchase-orders/po-6')
      expect(screen.getByRole('checkbox')).toBeChecked()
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
      renderPage()
      expect(screen.getByRole('checkbox')).not.toBeChecked()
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
      fireEvent.click(screen.getByRole('checkbox'))
      expect(screen.getByRole('checkbox')).toBeChecked()
      fireEvent.click(screen.getByRole('combobox'))
      fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
      expect(screen.getByRole('button', { name: text.order })).toBeEnabled()
    })

    it('blocks ordering with a reason while only covered lines are in the group', () => {
      setShortages({ data: [stocked] })
      renderPage()
      expect(screen.getByRole('button', { name: text.order })).toBeDisabled()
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

  describe('a pending requisition (AUT-1575)', () => {
    const sheet = {
      id: 'req-1',
      lines: [{ id: 'l1', reservationId: 'res-1', workshopTaskLineItemId: 'line-1', itemNo: 'BP-1', description: 'Bremsbeläge', workshopOrderNumber: 'WO-2026-0003', quantity: '1' }],
    } as unknown as PartsRequisition
    const otherVwShortage: PartsShortage = { ...brakePads, workshopTaskLineItemId: 'line-9', itemNo: 'ZF-9', description: 'Zündkerzen' }

    const seedPending = () =>
      window.sessionStorage.setItem(
        PENDING_REQUISITIONS_STORAGE_KEY,
        JSON.stringify([{ brandId: 7, make: 'VW', requisition: sheet, unitCostByLine: { 'line-1': 42.5 } }]),
      )

    it('hides only its own lines: a new shortage of the same make stays orderable', () => {
      seedPending()
      setShortages({ data: [brakePads, otherVwShortage] })
      renderPage()
      expect(screen.getByTestId('pending-requisition')).toBeInTheDocument()
      const rows = screen.getAllByTestId('shortage-row')
      expect(rows).toHaveLength(1)
      expect(rows[0]).toHaveTextContent('ZF-9 Zündkerzen')
    })

    it('drops the entry when the retry is rejected for good (409) and the make stays orderable', async () => {
      seedPending()
      setShortages({ data: [otherVwShortage] })
      mutate.mockImplementation((_vars, options) =>
        options.onError(new requisitionApi.RequisitionOrderError('x', sheet, {}, 409)),
      )
      renderPage()
      fireEvent.click(screen.getAllByRole('combobox')[0])
      fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
      fireEvent.click(screen.getAllByRole('button', { name: text.order })[0])
      expect(screen.queryByTestId('pending-requisition')).not.toBeInTheDocument()
      expect(screen.getByTestId('shortage-group')).toBeInTheDocument()
      expect(window.sessionStorage.getItem(PENDING_REQUISITIONS_STORAGE_KEY)).toBe('[]')
    })

    it('keeps the entry on a transient failure (500)', async () => {
      seedPending()
      setShortages({ data: [] })
      mutate.mockImplementation((_vars, options) =>
        options.onError(new requisitionApi.RequisitionOrderError('x', sheet, {}, 500)),
      )
      renderPage()
      fireEvent.click(screen.getByRole('combobox'))
      fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
      fireEvent.click(screen.getByRole('button', { name: text.order }))
      expect(screen.getByTestId('pending-requisition')).toBeInTheDocument()
    })

    it('keeps the entry when the vendor is not found (404): another vendor may still work', async () => {
      seedPending()
      setShortages({ data: [] })
      mutate.mockImplementation((_vars, options) =>
        options.onError(new requisitionApi.RequisitionOrderError('x', sheet, {}, 404)),
      )
      renderPage()
      fireEvent.click(screen.getByRole('combobox'))
      fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
      fireEvent.click(screen.getByRole('button', { name: text.order }))
      expect(screen.getByTestId('pending-requisition')).toBeInTheDocument()
    })

    it('offers the retry only vendors that carry the stored article brands (AUT-2757)', async () => {
      window.sessionStorage.setItem(
        PENDING_REQUISITIONS_STORAGE_KEY,
        JSON.stringify([{ brandId: 11, make: 'Skoda', requisition: sheet, unitCostByLine: {}, articleBrandIds: [9] }]),
      )
      setShortages({ data: [] })
      renderPage()
      fireEvent.click(screen.getByRole('combobox'))
      expect(await screen.findByRole('option', { name: 'Audi only' })).toBeInTheDocument()
      expect(screen.queryByRole('option', { name: 'Teile Nord' })).not.toBeInTheDocument()
    })

    it('ignores stored entries of an unknown shape', () => {
      window.sessionStorage.setItem(PENDING_REQUISITIONS_STORAGE_KEY, '[{"brandId":7}]')
      setShortages({ data: [] })
      renderPage()
      expect(screen.queryByTestId('pending-requisition')).not.toBeInTheDocument()
    })
  })
})
