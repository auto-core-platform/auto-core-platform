import { createHttpError } from '@/lib/error-utils'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import deCommon from '../../../../../locales/de/common.json'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import deEnums from '../../../../../locales/de/enums.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { changeUiLanguage } from '@/lib/i18n'
import { toast } from 'sonner'
import { formatDate } from '@/lib/format'
import { CardPlaceContext } from '@/lib/utils'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { runPurchaseOrderDetailMarkSent } from '@/features/actions/purchasing-vendor-actions'
import PurchaseOrderDetail from './PurchaseOrderDetail'
import { todayInputValue } from '@/lib/date-utils'
import { PurchaseOrderReceipts } from './PurchaseOrderReceipts'

registerGermanUiForTests()
import * as purchaseOrderApi from '@/api/purchase-orders'
import * as inventoryApi from '@/api/inventory'
import * as locationsApi from '@/api/locations'
import * as purchaseInvoiceApi from '@/api/usePurchaseInvoices'

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

const navigateMock = vi.hoisted(() => vi.fn())

const roleMock = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'DEMO' | 'TECH' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(roleMock.role) }))
import * as vendorsApi from '@/api/vendors'
vi.mock('@/api/purchase-orders')
// AUT-4579: an e-mail supplier; the order file card has its own tests.
vi.mock('@/api/order-files', () => ({ useOrderFiles: () => ({ data: undefined }) }))
vi.mock('@/api/purchase-order-history', () => ({
  usePurchaseOrderHistory: () => ({ data: { pages: [{ data: [], nextCursor: null }] }, isLoading: false, isError: false, refetch: vi.fn() }),
}))
vi.mock('@/api/inventory')
vi.mock('@/api/locations')
const deliveryTargetsMock = vi.hoisted(() => ({ data: undefined as unknown }))
vi.mock('@/api/purchase-deliveries', () => ({ useDeliveryTargets: () => ({ data: deliveryTargetsMock.data }) }))
vi.mock('@/api/usePurchaseInvoices')
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>(
    'react-router-dom',
  )
  return {
    ...actual,
    useParams: () => ({ id: 'po-1' }),
    useNavigate: () => navigateMock,
  }
})
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    promise: vi.fn((promise: Promise<unknown>) => promise),
  },
}))

beforeEach(() => {
  asMock(purchaseOrderApi.useUpdatePODeliveryDate).mockReturnValue({ mutate: vi.fn(), isPending: false })
  deliveryTargetsMock.data = undefined
})

const draftPurchaseOrder = {
  id: 'po-1',
  vendor_id: 'vendor-1',
  order_number: 'PO-2026-0001',
  status: 'DRAFT' as const,
  createdAt: '2026-08-18T00:00:00.000Z',
  vendor: {
    id: 'vendor-1',
    name: 'Bosch Automotive',
    supportedBrands: [{ id: 1, name: 'Bosch' }],
  },
  items: [
    {
      id: 'item-1',
      catalog_item_id: 'catalog-1',
      catalog_item: { sku: 'BRK-001', name: 'Brake pads' },
      quantity: 1,
      quantity_received: 0,
      unit_cost: '10.00',
    },
  ],
}

const MENUS = {
  status: /^(Status ändern|Change status)/,
  documents: deCommon.recordPage.documents,
  more: deCommon.peek.moreActions,
}
const menuButton = (menu: keyof typeof MENUS) => screen.queryByRole('button', { name: MENUS[menu] })
const openMenu = (menu: keyof typeof MENUS) => fireEvent.keyDown(menuButton(menu)!, { key: 'Enter' })
/** Names of the entries of a menu, or none while it has nothing to offer. */
const entriesOf = (menu: keyof typeof MENUS) => {
  if (!menuButton(menu)) return []
  openMenu(menu)
  const names = screen.getAllByRole('menuitem').map((entry) => entry.textContent)
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
  return names
}
/** Chooses a step out of a menu; it runs once the menu is closed. */
const choose = async (menu: keyof typeof MENUS, name: string) => {
  openMenu(menu)
  fireEvent.click(screen.getByRole('menuitem', { name }))
  // One turn for the closing menu, also with fake timers.
  if (vi.isFakeTimers()) await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  else await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const mainButton = () => within(screen.getByTestId('document-totals')).queryByRole('button')

describe('PurchaseOrderDetail autosave', () => {
  let queryClient: QueryClient
  let updateItem: ReturnType<typeof vi.fn>
  let markAsSent: ReturnType<typeof vi.fn>

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    vi.clearAllMocks()
    asMock(purchaseOrderApi.useDeletePurchaseOrder).mockReturnValue({ mutateAsync: vi.fn() })
    updateItem = vi.fn().mockResolvedValue({})
    markAsSent = vi.fn().mockResolvedValue({})

    asMock(purchaseOrderApi.usePurchaseOrder).mockReturnValue({
      data: draftPurchaseOrder,
      isLoading: false,
      error: null,
    })
    asMock(purchaseOrderApi.useUpdatePOItem).mockReturnValue({
      mutateAsync: updateItem,
    })
    asMock(purchaseOrderApi.useMarkPOSent).mockReturnValue({
      mutateAsync: markAsSent,
      isPending: false,
    })
    asMock(purchaseOrderApi.useSupplierInformedByPhone).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(purchaseOrderApi.useSendPurchaseOrder).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({}),
      isPending: false,
    })
    asMock(purchaseOrderApi.useCancelPurchaseOrder).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({}),
      isPending: false,
    })
    asMock(purchaseOrderApi.useAddPOItems).mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    })
    asMock(purchaseOrderApi.useDeletePOItem).mockReturnValue({
      mutate: vi.fn(),
    })
    asMock(purchaseOrderApi.usePurchaseOrderReceipts).mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    })
    asMock(purchaseOrderApi.useReceiveGoods).mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    })
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [] },
      isLoading: false,
    })
    asMock(locationsApi.useLocations).mockReturnValue({ data: [] })
    asMock(purchaseInvoiceApi.useUnbilledReceipts).mockReturnValue({
      data: [],
      isLoading: false,
    })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  const renderPage = () =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PurchaseOrderDetail />
        </MemoryRouter>
      </QueryClientProvider>,
    )

  it('commits an open quantity field before marking the PO as sent', async () => {
    vi.useFakeTimers()
    renderPage()

    fireEvent.click(screen.getByText('1', { selector: '.cursor-pointer' }))
    const qtyInput = screen
      .getAllByDisplayValue('1')
      .find((element) => element.getAttribute('aria-label') === 'Menge BRK-001')
    expect(qtyInput).toBeDefined()
    fireEvent.change(qtyInput!, {
      target: { value: '5' },
    })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(updateItem).not.toHaveBeenCalled()

    await choose('status', deFinance.actions.markAsSent)

    await act(async () => {
      await Promise.resolve()
    })

    expect(updateItem).toHaveBeenCalledWith({
      orderId: 'po-1',
      itemId: 'item-1',
      updates: { quantity: 5 },
    })
    expect(markAsSent).toHaveBeenCalledWith('po-1')
    expect(updateItem.mock.invocationCallOrder[0]).toBeLessThan(
      markAsSent.mock.invocationCallOrder[0],
    )
  })

  it('runs the page mark-as-sent handler when Cmd+K targets this order', () => {
    renderPage()

    expect(runPurchaseOrderDetailMarkSent('po-1')).toBe(true)
    expect(markAsSent).toHaveBeenCalledWith('po-1')
  })

  it('leaves mark-as-sent to the palette when the order is not the open page', () => {
    renderPage()

    expect(runPurchaseOrderDetailMarkSent('po-other')).toBe(false)
    expect(markAsSent).not.toHaveBeenCalled()
  })
})

const detail = deFinance.purchaseOrders.detail

const boschPart = {
  id: 'catalog-2',
  name: 'Brake disc',
  sku: 'BRK-002',
  price: 90,
  cost_price: 25,
  vendor_costs: [] as { vendor_id: string; last_cost: number }[],
  quantity_available: 4,
  brand: 'Bosch',
}
const mergePart = { ...boschPart, id: 'catalog-1', sku: 'BRK-001', name: 'Brake pads' }
const otherBrandPart = { ...boschPart, id: 'catalog-9', sku: 'OTH-009', name: 'Wiper', brand: 'Other', brand_vendors: [{ id: 'vendor-2', name: 'Other Supplies' }] }

describe('PurchaseOrderDetail behavior', () => {
  let updateMutateAsync: ReturnType<typeof vi.fn>
  let updateMutate: ReturnType<typeof vi.fn>
  let addMutate: ReturnType<typeof vi.fn>
  let deleteMutate: ReturnType<typeof vi.fn>
  let deleteOrderAsync: ReturnType<typeof vi.fn>
  let receiveMutate: ReturnType<typeof vi.fn>
  let markAsSentAsync: ReturnType<typeof vi.fn>
  let cancelOrderAsync: ReturnType<typeof vi.fn>

  const setPo = (po: unknown) =>
    asMock(purchaseOrderApi.usePurchaseOrder).mockReturnValue({
      data: po,
      isLoading: false,
      error: null,
    })
  const setInventory = (items: unknown[], otherBrandItems: unknown[] = []) =>
    asMock(inventoryApi.useInventory).mockImplementation((params: { notVendorId?: string }) => ({
      data: { data: params.notVendorId ? otherBrandItems : items },
    }))
  const warehouse = (id: string, code: string, name: string) => ({ id, code, name, type: 'warehouse' })
  const setLocations = (rows: unknown[]) =>
    asMock(locationsApi.useLocations).mockReturnValue({ data: rows })
  const setUnbilled = (items: unknown[]) =>
    asMock(purchaseInvoiceApi.useUnbilledReceipts).mockReturnValue({ data: items.map((item) => ({ quantityPending: 1, ...(item as object) })) })
  const succeedWith = (mutate: ReturnType<typeof vi.fn>) =>
    mutate.mockImplementation((_vars, options) => options.onSuccess())
  const failWith = (mutate: ReturnType<typeof vi.fn>) =>
    mutate.mockImplementation((_vars, options) => options.onError(new Error('boom')))

  beforeEach(() => {
    vi.clearAllMocks()
    roleMock.role = 'ADMIN'
    updateMutateAsync = vi.fn().mockResolvedValue({})
    updateMutate = vi.fn()
    addMutate = vi.fn()
    deleteMutate = vi.fn()
    receiveMutate = vi.fn()
    markAsSentAsync = vi.fn().mockResolvedValue({})

    setLocations([warehouse('wh-parts', 'WH-VIE-01', 'Teilelager')])
    setPo(draftPurchaseOrder)
    setInventory([])
    setUnbilled([])
    asMock(purchaseOrderApi.useUpdatePOItem).mockReturnValue({
      mutate: updateMutate,
      mutateAsync: updateMutateAsync,
    })
    asMock(purchaseOrderApi.useMarkPOSent).mockReturnValue({
      mutateAsync: markAsSentAsync,
      isPending: false,
    })
    asMock(purchaseOrderApi.useSupplierInformedByPhone).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(purchaseOrderApi.useSendPurchaseOrder).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({}),
      isPending: false,
    })
    cancelOrderAsync = vi.fn().mockResolvedValue({})
    asMock(purchaseOrderApi.useCancelPurchaseOrder).mockReturnValue({
      mutateAsync: cancelOrderAsync,
      isPending: false,
    })
    asMock(purchaseOrderApi.useAddPOItems).mockReturnValue({ mutate: addMutate, isPending: false })
    deleteOrderAsync = vi.fn().mockResolvedValue('po-1')
    asMock(purchaseOrderApi.useDeletePurchaseOrder).mockReturnValue({ mutateAsync: deleteOrderAsync })
    asMock(purchaseOrderApi.useDeletePOItem).mockReturnValue({ mutate: deleteMutate })
    asMock(purchaseOrderApi.usePurchaseOrderReceipts).mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    })
    asMock(purchaseOrderApi.useReceiveGoods).mockReturnValue({
      mutate: receiveMutate,
      isPending: false,
    })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const renderPage = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <PurchaseOrderDetail />
          <EntityActionConfirmHost />
        </MemoryRouter>
      </QueryClientProvider>,
    )

  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })

  const rowFor = (sku: string) => screen.getByText(sku, { selector: 'td span, td a' }).closest('tr')!
  const searchInput = () => screen.getByPlaceholderText(detail.searchPartsPlaceholder)
  const qtyInput = () => screen.getByPlaceholderText(detail.qtyPlaceholder)
  const addButton = () => screen.getByRole('button', { name: detail.addButton })
  const unlockOrder = () => {
    fireEvent.click(screen.getByRole('button', { name: detail.editOrder }))
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: detail.editOrderConfirm.confirm,
      }),
    )
  }
  const openEditor = () => fireEvent.click(screen.getByRole('button', { name: '1' }))

  describe('load states', () => {
    // Regression: the loading state was a bare text block instead of a skeleton.
    it('WHEN the purchase order is loading THEN a Skeleton is shown instead of the loading text', async () => {
      asMock(purchaseOrderApi.usePurchaseOrder).mockReturnValue({ data: undefined, isPending: true, error: null })
      const { container } = renderPage()
      expect(await screen.findByRole('status')).toHaveTextContent(deFinance.shared.loading)
      expect(container.querySelector('.animate-pulse')).not.toBeNull()
    })

    // Regression: without a network the page loaded forever.
    it('WHEN there is no network THEN it says so and offers a second try and the way back', () => {
      const refetch = vi.fn()
      asMock(purchaseOrderApi.usePurchaseOrder).mockReturnValue({ data: undefined, isPending: true, fetchStatus: 'paused', error: null, refetch })
      renderPage()
      expect(screen.queryByRole('status')).toBeNull()
      expect(screen.getByText(deFinance.purchaseOrders.detail.loadError)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: deFinance.purchaseOrders.detail.backToList })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: deCommon.recordPage.retry }))
      expect(refetch).toHaveBeenCalledTimes(1)
    })

    // Regression: the missing order was a bare text block, not the shared Empty.
    it('WHEN the purchase order does not exist THEN the shared Empty is shown with the German text', () => {
      asMock(purchaseOrderApi.usePurchaseOrder).mockReturnValue({ data: undefined, isLoading: false, error: null })
      const { container } = renderPage()

      expect(container.querySelector('[data-slot="empty"]')).toHaveTextContent(deFinance.purchaseOrders.detail.notFound)
    })

    it('shows the load error before the not-found text', () => {
      asMock(purchaseOrderApi.usePurchaseOrder).mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error('x'),
      })
      renderPage()
      expect(screen.getByText(detail.loadError)).toBeInTheDocument()
    })

    it('WHEN the API answers 404 THEN not found with a way back to the list is shown, not the load error', () => {
      asMock(purchaseOrderApi.usePurchaseOrder).mockReturnValue({
        data: undefined,
        isLoading: false,
        error: Object.assign(new Error('x'), { status: 404 }),
      })
      renderPage()
      expect(screen.getByText(detail.notFound)).toBeInTheDocument()
      expect(screen.queryByText(detail.loadError)).toBeNull()
      expect(screen.getByRole('link', { name: detail.backToList })).toHaveAttribute('href', '/purchase-orders')
    })

    it('shows the not-found text when there is no order', () => {
      setPo(undefined)
      renderPage()
      expect(screen.getByText(detail.notFound)).toBeInTheDocument()
    })
  })

  describe('header and summary cards', () => {
    it('renders the draft order with vendor card, counts and header actions', () => {
      setPo({
        ...draftPurchaseOrder,
        vendor: { ...draftPurchaseOrder.vendor, email: 'sales@bosch.test', account_number: 'K-77' },
      })
      renderPage()

      expect(screen.getByRole('heading', { name: 'PO-2026-0001' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Bosch Automotive' })).toHaveAttribute('href', '/vendors/vendor-1')
      expect(screen.getByText(formatDate('2026-08-18T00:00:00.000Z'))).toBeInTheDocument()
      expect(screen.getByText('sales@bosch.test')).toBeInTheDocument()
      expect(screen.getByText('Konto: K-77')).toBeInTheDocument()
      expect(mainButton()).toHaveTextContent(deFinance.actions.send)
      expect(entriesOf('status')).toEqual([deFinance.actions.markAsSent])
      expect(screen.getByRole('button', { name: detail.viewPdf })).toBeEnabled()
      // Nothing to bill yet: the count stands in the blocked step.
      expect(entriesOf('more')).toEqual([deFinance.actions.receiveGoods, 'Eingangsrechnung anlegen (0 Positionen)', detail.deleteDraft])
    })

    it('AUT-2574: an inactive vendor disables send and mark-as-sent and says why', () => {
      setPo({
        ...draftPurchaseOrder,
        vendor: { ...draftPurchaseOrder.vendor, is_active: false },
      })
      renderPage()

      const reason = screen.getByText(deFinance.purchaseOrders.detail.vendorInactiveReason)
      expect(mainButton()).toHaveTextContent(deFinance.actions.send)
      expect(mainButton()).toBeDisabled()
      expect(mainButton()).toHaveAttribute('aria-describedby', reason.id)
      openMenu('status')
      const markAsSent = screen.getByRole('menuitem', { name: new RegExp(deFinance.actions.markAsSent) })
      expect(markAsSent).toHaveAttribute('aria-disabled', 'true')
      expect(markAsSent).toHaveTextContent(deFinance.purchaseOrders.detail.vendorInactiveReason)
    })

    it('AUT-2574: an active vendor shows no inactive reason', () => {
      renderPage()
      expect(screen.queryByText(deFinance.purchaseOrders.detail.vendorInactiveReason)).not.toBeInTheDocument()
    })

    it('omits vendor email and account number when missing', () => {
      renderPage()
      expect(screen.queryByText(/Konto:/)).not.toBeInTheDocument()
      expect(screen.queryByText(/@/)).not.toBeInTheDocument()
    })

    it('hides the draft-only actions for a sent order and keeps goods receipt on a completed order (AUT-3292)', () => {
      setPo({ ...draftPurchaseOrder, status: 'SENT' })
      const { unmount } = renderPage()
      expect(entriesOf('status')).toEqual([deFinance.actions.cancelOrder])
      expect(mainButton()).toHaveTextContent(deFinance.actions.receiveGoods)
      unmount()

      setPo({ ...draftPurchaseOrder, status: 'COMPLETED' })
      const completed = renderPage()
      expect(entriesOf('more')).toContain(deFinance.actions.receiveGoods)
      completed.unmount()

      setPo({ ...draftPurchaseOrder, status: 'CANCELLED' })
      renderPage()
      expect(mainButton()).toBeNull()
      expect(entriesOf('more')).not.toContain(deFinance.actions.receiveGoods)
    })

    it.each([
      ['DRAFT', 0, deFinance.actions.send],
      ['SENT', 0, deFinance.actions.receiveGoods],
      ['PARTIAL', 0, deFinance.actions.receiveGoods],
      // A first delivery can be billed, but the rest is still to come.
      ['PARTIAL', 1, deFinance.actions.receiveGoods],
      ['COMPLETED', 1, 'Eingangsrechnung anlegen (1 Position)'],
      ['COMPLETED', 0, null],
      ['CANCELLED', 0, null],
      ['CANCELLED', 1, null],
    ] as const)('WHEN the order is %s with %i unbilled receipts THEN the one main button is %s', (status, unbilled, name) => {
      setPo({ ...draftPurchaseOrder, status })
      setUnbilled(unbilled ? [{ purchaseOrderNumber: 'PO-2026-0001' }] : [])
      renderPage()
      expect(mainButton()?.textContent ?? null).toBe(name)
      if (status === 'PARTIAL' && unbilled) expect(entriesOf('more')).toContain('Eingangsrechnung anlegen (1 Position)')
    })

    it('WHEN a draft has no lines THEN sending and receiving are blocked and say what to do', () => {
      setPo({ ...draftPurchaseOrder, items: [] })
      renderPage()
      expect(mainButton()).toBeDisabled()
      expect(mainButton()).toHaveAccessibleDescription(detail.noItemsReason)
      expect(screen.getByTestId('po-no-items-hint')).toBeInTheDocument()
      openMenu('more')
      expect(screen.getByRole('menuitem', { name: new RegExp(deFinance.actions.receiveGoods) })).toHaveAttribute('aria-disabled', 'true')
    })

    it('WHEN a line has no price THEN the totals are incomplete, never 0', () => {
      setPo({ ...draftPurchaseOrder, items: [{ ...draftPurchaseOrder.items[0], unit_cost: null }] })
      renderPage()
      expect(screen.getByTestId('po-total-net')).toHaveTextContent(detail.valueIncomplete)
      expect(screen.getByTestId('po-open-value')).toHaveTextContent(detail.valueIncomplete)
      expect(screen.getByTestId('po-lines-without-cost')).toHaveTextContent('1 Position ohne EK')
      expect(screen.getByTestId('po-missing-cost-markSent')).toBeInTheDocument()
    })

    it.each(['DRAFT', 'SENT', 'PARTIAL'] as const)(
      'AUT-1554: a read-only role (DEMO) sees a %s order without actions, quick add, editable lines or unlock',
      (status) => {
        roleMock.role = 'DEMO'
        setPo({ ...draftPurchaseOrder, status })
        renderPage()
        expect(screen.getByRole('heading', { name: 'PO-2026-0001' })).toBeInTheDocument()
        expect(screen.queryByPlaceholderText(detail.searchPartsPlaceholder)).not.toBeInTheDocument()
        expect(screen.queryByTestId('po-edit-order')).not.toBeInTheDocument()
        expect(screen.queryByRole('button', { name: detail.editOrder })).not.toBeInTheDocument()
        expect(mainButton()).toBeNull()
        expect(screen.getByRole('button', { name: detail.viewPdf })).toBeEnabled()
        // Reading is all that is left.
        for (const menu of ['status', 'more'] as const) expect(menuButton(menu)).toBeNull()
        expect(screen.queryByRole('button', { name: '1' })).not.toBeInTheDocument()
      },
    )

    describe('AUT-1573 delete draft from the header menu', () => {
      const chooseDelete = () => choose('more', detail.deleteDraft)
      const confirm = () =>
        fireEvent.click(
          within(screen.getByRole('alertdialog')).getByRole('button', { name: deFinance.actions.delete }),
        )

      it('WHEN the draft delete is confirmed THEN it is deleted and the list opens', async () => {
        renderPage()
        await chooseDelete()
        expect(deleteOrderAsync).not.toHaveBeenCalled()
        confirm()
        await vi.waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/purchase-orders'))
        expect(deleteOrderAsync).toHaveBeenCalledWith('po-1')
        expect(toast.success).toHaveBeenCalledWith(deFinance.purchaseOrders.list.deleted)
      })

      it('WHEN the confirmation is cancelled THEN nothing is deleted', async () => {
        renderPage()
        await chooseDelete()
        fireEvent.click(
          within(screen.getByRole('alertdialog')).getByRole('button', { name: deCommon.actions.cancel }),
        )
        expect(deleteOrderAsync).not.toHaveBeenCalled()
        expect(navigateMock).not.toHaveBeenCalledWith('/purchase-orders')
      })

      it('WHEN the delete fails THEN the error is shown and the detail stays', async () => {
        deleteOrderAsync.mockRejectedValue(new Error('boom'))
        renderPage()
        await chooseDelete()
        confirm()
        await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith(deFinance.purchaseOrders.list.deleteFailed))
        expect(navigateMock).not.toHaveBeenCalledWith('/purchase-orders')
      })

      it.each(['SENT', 'PARTIAL', 'COMPLETED'] as const)('offers a %s order the PDF but no delete', (status) => {
        setPo({ ...draftPurchaseOrder, status })
        renderPage()
        expect(screen.getByRole('button', { name: detail.viewPdf })).toBeEnabled()
        expect(entriesOf('more')).not.toContain(detail.deleteDraft)
      })

      it('offers a read-only role the PDF but no delete', () => {
        roleMock.role = 'DEMO'
        renderPage()
        expect(screen.getByRole('button', { name: detail.viewPdf })).toBeEnabled()
        expect(entriesOf('more')).not.toContain(detail.deleteDraft)
      })

      it('WHEN "PDF ansehen" is chosen THEN the order PDF is fetched in the UI language', async () => {
        const blob = new Blob(['%PDF'])
        asMock(purchaseOrderApi.fetchPurchaseOrderPdf).mockResolvedValue(blob)
        const tab = { location: { href: '' }, close: vi.fn() }
        vi.spyOn(window, 'open').mockReturnValue(tab as never)
        URL.createObjectURL = vi.fn(() => 'blob:po-pdf')
        renderPage()
        fireEvent.click(screen.getByRole('button', { name: detail.viewPdf }))
        await vi.waitFor(() => expect(tab.location.href).toBe('blob:po-pdf'))
        expect(purchaseOrderApi.fetchPurchaseOrderPdf).toHaveBeenCalledWith('po-1', 'de')
      })
    })

    it('WHEN the order has bills THEN the vendor and every bill number are links', () => {
      setPo({
        ...draftPurchaseOrder,
        status: 'COMPLETED',
        invoices: [
          { id: 'bill-1', number: 'ER-2026-0001' },
          { id: 'bill-2', number: 'V-77' },
        ],
      })
      renderPage()
      expect(screen.getByRole('link', { name: 'Bosch Automotive' })).toHaveAttribute('href', '/vendors/vendor-1')
      expect(screen.getByRole('link', { name: 'ER-2026-0001' })).toHaveAttribute('href', '/purchase-bills/bill-1')
      expect(screen.getByRole('link', { name: 'V-77' })).toHaveAttribute('href', '/purchase-bills/bill-2')
    })

    it('WHEN the order has no bill THEN there is no bill section', () => {
      renderPage()
      expect(screen.queryByTestId('po-invoice-links')).not.toBeInTheDocument()
      expect(screen.queryByText(detail.invoices)).not.toBeInTheDocument()
      expect(screen.queryByTestId('po-bills-card')).not.toBeInTheDocument()
    })

    it('disables the bill button without unbilled receipts of this order', () => {
      setUnbilled([{ purchaseOrderNumber: 'PO-OTHER' }])
      renderPage()
      openMenu('more')
      expect(screen.getByRole('menuitem', { name: /Eingangsrechnung anlegen \(0 Positionen\)/ })).toHaveAttribute('aria-disabled', 'true')
    })

    it('counts unbilled receipts of this order and navigates to the bill form', () => {
      setPo({ ...draftPurchaseOrder, status: 'COMPLETED' })
      setUnbilled([{ purchaseOrderNumber: 'PO-2026-0001' }, { purchaseOrderNumber: 'PO-OTHER' }])
      renderPage()

      expect(purchaseInvoiceApi.useUnbilledReceipts).toHaveBeenCalledWith('vendor-1', undefined, { purchaseOrderId: 'po-1' })
      const button = screen.getByRole('button', { name: 'Eingangsrechnung anlegen (1 Position)' })
      expect(button).toBeEnabled()
      expect(screen.getByTestId('po-unbilled-count')).toHaveTextContent('1 Position')
      fireEvent.click(button)
      expect(navigateMock).toHaveBeenCalledWith('/purchase-bills/new?vendorId=vendor-1&poId=po-1')
    })
  })

  describe('line item table', () => {
    it('renders ordered, received, remaining and formatted cost', () => {
      setPo({
        ...draftPurchaseOrder,
        items: [{ ...draftPurchaseOrder.items[0], quantity: 5, quantity_received: 2, unit_cost: 10 }],
      })
      renderPage()

      const row = within(rowFor('BRK-001'))
      expect(row.getByText('Brake pads')).toBeInTheDocument()
      expect(row.getByText('5')).toBeInTheDocument()
      expect(row.getByText('2')).toBeInTheDocument()
      expect(row.getByText('3')).toBeInTheDocument()
      expect(row.getByText(/10,00/)).toBeInTheDocument()
    })

    it('AUT-2644: links the SKU to the part for members with stock access', () => {
      setPo(draftPurchaseOrder)
      renderPage()

      const link = within(rowFor('BRK-001')).getByTestId('po-line-sku-link')
      expect(link).toHaveAttribute('href', '/inventory/catalog-1')
      expect(link).toHaveClass('whitespace-nowrap')
    })

    it('AUT-2644: shows the SKU as plain text without stock access', () => {
      roleMock.role = 'TECH'
      setPo(draftPurchaseOrder)
      renderPage()

      expect(screen.queryByTestId('po-line-sku-link')).not.toBeInTheDocument()
      expect(within(rowFor('BRK-001')).getByText('BRK-001')).toBeInTheDocument()
    })

    it('shows the line total, the net total and the open value in de-AT format', () => {
      setPo({
        ...draftPurchaseOrder,
        items: [
          { ...draftPurchaseOrder.items[0], quantity: 8, quantity_received: 3, unit_cost: '67.00' },
          { ...draftPurchaseOrder.items[0], id: 'item-2', quantity: 1, quantity_received: 0, unit_cost: '1234.50' },
        ],
      })
      renderPage()

      const totals = screen.getAllByTestId('po-line-total').map((cell) => cell.textContent?.replace(/\s/g, ' '))
      expect(totals[0]).toMatch(/536,00/)
      expect(totals[1]).toMatch(/1\.234,50/)
      expect(screen.getByTestId('po-total-net').textContent).toMatch(/1\.770,50/)
      expect(screen.getByTestId('po-open-value').textContent).toMatch(/1\.569,50/)
    })

    it('falls back for a missing catalog item and a missing unit cost', () => {
      setPo({
        ...draftPurchaseOrder,
        items: [{ ...draftPurchaseOrder.items[0], catalog_item: null, unit_cost: null }],
      })
      renderPage()

      const row = within(rowFor(deFinance.shared.notAvailable))
      expect(row.getByText(deFinance.shared.unknownItem)).toBeInTheDocument()
      expect(row.getByText(detail.unitCostMissing)).toBeInTheDocument()
      expect(
        row.getByRole('button', {
          name: `${detail.deleteItem} ${deFinance.shared.notAvailable} ${deFinance.shared.unknownItem}`,
        }),
      ).toBeInTheDocument()
    })

    // The API sends Prisma decimals as strings; i18next only pluralizes a numeric count (AUT-2429).
    it.each([
      { lang: 'de' as const, accepted: '2', rejected: '3', lines: ['2 Stück Mehrlieferung angenommen', '3 Stück an Lieferant zurückgesendet'] },
      { lang: 'de' as const, accepted: '1.000', rejected: '2.000', lines: ['1 Stück Mehrlieferung angenommen', '2 Stück an Lieferant zurückgesendet'] },
      { lang: 'en' as const, accepted: '2', rejected: '2', lines: ['2 units over-delivery accepted', '2 units returned to vendor'] },
      { lang: 'en' as const, accepted: '1.000', rejected: '1.000', lines: ['1 unit over-delivery accepted', '1 unit returned to vendor'] },
    ])('notes string quantities $accepted/$rejected on the line for the invoice check ($lang)', async ({ lang, accepted, rejected, lines }) => {
      await changeUiLanguage(lang)
      setPo({
        ...draftPurchaseOrder,
        status: 'PARTIAL',
        items: [
          {
            ...draftPurchaseOrder.items[0],
            quantity: 12,
            quantity_received: 10,
            quantity_over_accepted: accepted as unknown as number,
            quantity_rejected: rejected as unknown as number,
          },
        ],
      })
      renderPage()

      const note = screen.getByTestId('over-delivery-note-item-1')
      for (const line of lines) expect(within(note).getByText(line)).toBeInTheDocument()
    })

    it('shows no over-delivery note for zero string quantities', () => {
      setPo({
        ...draftPurchaseOrder,
        items: [
          {
            ...draftPurchaseOrder.items[0],
            quantity_over_accepted: '0' as unknown as number,
            quantity_rejected: '0.000' as unknown as number,
          },
        ],
      })
      renderPage()
      expect(screen.queryByTestId('over-delivery-note-item-1')).not.toBeInTheDocument()
    })

    it('shows no over-delivery note for a regular line', () => {
      renderPage()
      expect(screen.queryByTestId('over-delivery-note-item-1')).not.toBeInTheDocument()
    })

    it.each([
      [null, true],
      ['10.00', false],
    ])('AUT-3291: a partly received line with price %s can be priced: %s', (unitCost, editable) => {
      setPo({
        ...draftPurchaseOrder,
        items: [{ ...draftPurchaseOrder.items[0], quantity: 3, quantity_received: 1, unit_cost: unitCost }],
      })
      renderPage()
      expect(screen.queryAllByRole('button', { name: new RegExp(`^${detail.editCost}:`) }).length > 0).toBe(editable)
    })

    it('shows no delete icon on a received line', () => {
      setPo({
        ...draftPurchaseOrder,
        items: [{ ...draftPurchaseOrder.items[0], quantity: 3, quantity_received: 1 }],
      })
      renderPage()

      expect(within(rowFor('BRK-001')).queryByRole('button', { name: /Position löschen/ })).not.toBeInTheDocument()
    })

    it('does not delete when the confirm dialog is declined', () => {
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: /Position löschen/ }))
      const dialog = screen.getByRole('alertdialog')
      expect(within(dialog).getByText(detail.deleteItemConfirm)).toBeInTheDocument()
      fireEvent.click(within(dialog).getByRole('button', { name: deCommon.actions.cancel }))
      expect(deleteMutate).not.toHaveBeenCalled()
    })

    it('deletes a line and reports success', () => {
      succeedWith(deleteMutate)
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: /Position löschen/ }))
      const dialog = screen.getByRole('alertdialog')
      fireEvent.click(within(dialog).getByRole('button', { name: deFinance.actions.delete }))
      expect(deleteMutate).toHaveBeenCalledWith({ orderId: 'po-1', itemId: 'item-1' }, expect.any(Object))
      expect(toast.success).toHaveBeenCalledWith(detail.toast.itemDeleted)
    })

    it('reports a failed delete with the translated fallback', () => {
      failWith(deleteMutate)
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: /Position löschen/ }))
      const dialog = screen.getByRole('alertdialog')
      fireEvent.click(within(dialog).getByRole('button', { name: deFinance.actions.delete }))
      expect(toast.error).toHaveBeenCalledWith(detail.toast.deleteItemFailed)
    })
  })

  describe('inline quantity editing', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    it('opens an editor with the current quantity and closes it on Escape', () => {
      renderPage()
      openEditor()
      const input = screen.getByRole('textbox', { name: 'Menge BRK-001' })
      expect(input).toHaveValue('1')
      fireEvent.keyDown(input, { key: 'Escape' })
      expect(screen.queryByRole('textbox', { name: 'Menge BRK-001' })).not.toBeInTheDocument()
      expect(updateMutateAsync).not.toHaveBeenCalled()
    })

    it('closes without saving on blur when the value is unchanged', async () => {
      renderPage()
      openEditor()
      fireEvent.blur(screen.getByRole('textbox', { name: 'Menge BRK-001' }))
      await advance(1000)
      expect(screen.queryByRole('textbox', { name: 'Menge BRK-001' })).not.toBeInTheDocument()
      expect(updateMutateAsync).not.toHaveBeenCalled()
    })

    it.each(['DRAFT', 'SENT'])(
      'WHEN a %s order quantity is typed and Escape is pressed after a long pause THEN nothing is saved and the old value returns',
      async (status) => {
        setPo({ ...draftPurchaseOrder, status })
        renderPage()
        if (status === 'SENT') unlockOrder()
        openEditor()
        fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '55' } })
        await advance(5000)
        fireEvent.keyDown(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { key: 'Escape' })
        await advance(5000)
        expect(updateMutateAsync).not.toHaveBeenCalled()
        expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument()
      },
    )

    it('saves only the committed value, without intermediate states, and shows the saved indicator', async () => {
      renderPage()
      openEditor()
      fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '5' } })
      await advance(5000)
      fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '55' } })
      await advance(5000)
      expect(updateMutateAsync).not.toHaveBeenCalled()

      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { key: 'Enter' })
      await advance(0)
      expect(updateMutateAsync).toHaveBeenCalledTimes(1)
      expect(updateMutateAsync).toHaveBeenCalledWith({
        orderId: 'po-1',
        itemId: 'item-1',
        updates: { quantity: 55 },
      })
      expect(screen.getByText(deCommon.documentSave.saved)).toBeInTheDocument()
    })

    it('closes without saving on Enter when the value is unchanged', async () => {
      renderPage()
      openEditor()
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { key: 'Enter' })
      await advance(0)
      expect(screen.queryByRole('textbox', { name: 'Menge BRK-001' })).not.toBeInTheDocument()
      expect(updateMutateAsync).not.toHaveBeenCalled()
    })

    it('WHEN the field was left and the save still runs THEN mark-as-sent waits for it', async () => {
      let finishSave: () => void = () => {}
      updateMutateAsync.mockReturnValue(new Promise<void>((resolve) => { finishSave = resolve }))
      renderPage()
      openEditor()
      fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '6' } })
      fireEvent.blur(screen.getByRole('textbox', { name: 'Menge BRK-001' }))
      await choose('status', deFinance.actions.markAsSent)
      await advance(1000)
      expect(markAsSentAsync).not.toHaveBeenCalled()

      await act(async () => finishSave())
      await advance(0)
      expect(markAsSentAsync).toHaveBeenCalledWith('po-1')
      expect(updateMutateAsync).toHaveBeenCalledTimes(1)
    })

    const holdSave = () => {
      let settle = { resolve: () => {}, reject: () => {} }
      updateMutateAsync.mockReturnValue(
        new Promise<void>((resolve, reject) => {
          settle = { resolve: () => resolve(), reject: () => reject(new Error('rejected')) }
        }),
      )
      return { resolve: () => act(async () => settle.resolve()), reject: () => act(async () => settle.reject()) }
    }
    const typeQuantity = (value: string) =>
      fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value } })
    const markAsSent = () => choose('status', deFinance.actions.markAsSent)

    it('WHEN the save is rejected THEN the order is not marked as sent until the line was opened again', async () => {
      const save = holdSave()
      renderPage()
      openEditor()
      typeQuantity('100000')
      await markAsSent()
      await save.reject()
      await advance(0)
      expect(markAsSentAsync).not.toHaveBeenCalled()
      expect(toast.error).toHaveBeenCalledWith(detail.toast.quantityNotSaved)

      await markAsSent()
      await advance(0)
      expect(markAsSentAsync).not.toHaveBeenCalled()

      openEditor()
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { key: 'Escape' })
      await markAsSent()
      await advance(0)
      expect(markAsSentAsync).toHaveBeenCalledWith('po-1')
    })

    it('WHEN the save fails while the send dialog is open THEN nothing is sent', async () => {
      const sendAsync = vi.fn().mockResolvedValue({})
      asMock(purchaseOrderApi.useSendPurchaseOrder).mockReturnValue({ mutateAsync: sendAsync, isPending: false })
      const save = holdSave()
      renderPage()
      openEditor()
      typeQuantity('6')
      fireEvent.blur(screen.getByRole('textbox', { name: 'Menge BRK-001' }))
      fireEvent.click(screen.getByRole('button', { name: deFinance.actions.send }))
      await save.reject()
      const dialog = within(screen.getByRole('dialog'))
      fireEvent.change(dialog.getByLabelText(detail.send.recipient), { target: { value: 'sales@teilehandel.example' } })
      fireEvent.click(dialog.getByRole('button', { name: detail.send.submit }))
      await advance(0)
      expect(sendAsync).not.toHaveBeenCalled()
      expect(toast.error).toHaveBeenCalledWith(detail.toast.quantityNotSaved)
    })

    it('WHEN mark-as-sent is triggered twice while the save is running THEN it runs once', async () => {
      const save = holdSave()
      renderPage()
      openEditor()
      typeQuantity('6')
      await markAsSent()
      openMenu('status')
      expect(screen.getByRole('menuitem', { name: deFinance.actions.markAsSent })).toHaveAttribute('aria-disabled', 'true')
      act(() => {
        runPurchaseOrderDetailMarkSent('po-1')
      })
      await save.resolve()
      await advance(0)
      expect(markAsSentAsync).toHaveBeenCalledTimes(1)
    })

    it('does not autosave an invalid or unchanged quantity', async () => {
      renderPage()
      openEditor()
      fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '0' } })
      fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '01' } })
      await advance(1000)
      expect(updateMutateAsync).not.toHaveBeenCalled()
    })

    it.each(['0', '-1'])('WHEN the quantity %s is typed THEN the field shows a message and nothing is saved', async (value) => {
      renderPage()
      openEditor()
      const input = screen.getByRole('textbox', { name: 'Menge BRK-001' })
      fireEvent.change(input, { target: { value } })
      expect(screen.getByRole('alert')).toHaveTextContent(detail.quantityInvalid)
      const invalid = screen.getByRole('textbox', { name: 'Menge BRK-001' })
      expect(invalid).toHaveAttribute('aria-invalid', 'true')
      expect(invalid).toHaveAccessibleDescription(detail.quantityInvalid)
      fireEvent.change(invalid, { target: { value: '3' } })
      expect(screen.queryByText(detail.quantityInvalid)).not.toBeInTheDocument()
      await advance(10)
      expect(updateMutateAsync).not.toHaveBeenCalledWith(expect.objectContaining({ updates: { quantity: Number(value) } }))
    })

    it('saves immediately on blur with a changed value and closes the editor', async () => {
      renderPage()
      openEditor()
      fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '6' } })
      fireEvent.blur(screen.getByRole('textbox', { name: 'Menge BRK-001' }))
      await advance(0)
      expect(updateMutateAsync).toHaveBeenCalledWith({
        orderId: 'po-1',
        itemId: 'item-1',
        updates: { quantity: 6 },
      })
      expect(screen.queryByRole('textbox', { name: 'Menge BRK-001' })).not.toBeInTheDocument()
    })

    it('saves immediately on Enter', async () => {
      renderPage()
      openEditor()
      fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '7' } })
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { key: 'Enter' })
      await advance(0)
      expect(updateMutateAsync).toHaveBeenCalledTimes(1)
      expect(updateMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ updates: { quantity: 7 } }),
      )
      expect(screen.queryByRole('textbox', { name: 'Menge BRK-001' })).not.toBeInTheDocument()
    })

    it('keeps the editor open and saves nothing for a non-positive quantity on Enter', async () => {
      renderPage()
      openEditor()
      fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '0' } })
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { key: 'Enter' })
      await advance(1000)
      expect(screen.getByRole('textbox', { name: 'Menge BRK-001' })).toBeInTheDocument()
      expect(updateMutateAsync).not.toHaveBeenCalled()
    })

    it('refuses to reduce a line below the received quantity', async () => {
      setPo({
        ...draftPurchaseOrder,
        items: [{ ...draftPurchaseOrder.items[0], quantity: 5, quantity_received: 3 }],
      })
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: '5' }))
      fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '2' } })
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { key: 'Enter' })

      expect(toast.error).toHaveBeenCalledWith(detail.toast.invalidQuantity, {
        description: 'Menge kann nicht unter 3 (bereits empfangen) reduziert werden',
      })
      expect(screen.queryByRole('textbox', { name: 'Menge BRK-001' })).not.toBeInTheDocument()
      expect(updateMutateAsync).not.toHaveBeenCalled()
    })

    it.each(['Enter', 'blur'])(
      'saves nothing when %s refuses a quantity below the received one',
      async (trigger) => {
        setPo({
          ...draftPurchaseOrder,
          items: [{ ...draftPurchaseOrder.items[0], quantity: 5, quantity_received: 3 }],
        })
        renderPage()
        fireEvent.click(screen.getByRole('button', { name: '5' }))
        fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '2' } })
        if (trigger === 'Enter') {
          fireEvent.keyDown(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { key: 'Enter' })
        } else {
          fireEvent.blur(screen.getByRole('textbox', { name: 'Menge BRK-001' }))
        }

        expect(toast.error).toHaveBeenCalledTimes(1)
        await advance(1000)
        expect(updateMutateAsync).not.toHaveBeenCalled()
      },
    )

    it.each(['SENT', 'PARTIAL'])(
      'WHEN the unlocked order is %s and the quantity changes THEN it is saved with a toast',
      async (status) => {
        setPo({ ...draftPurchaseOrder, status })
        renderPage()
        unlockOrder()
        openEditor()
        fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '4' } })
        fireEvent.keyDown(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { key: 'Enter' })
        await advance(0)
        expect(updateMutateAsync).toHaveBeenCalledWith({
          orderId: 'po-1',
          itemId: 'item-1',
          updates: { quantity: 4 },
        })
        expect(toast.success).toHaveBeenCalledWith('Menge auf 4 aktualisiert')
      },
    )

    it.each(['SENT', 'PARTIAL'])(
      'WHEN the unlocked order is %s and the value is typed but not committed THEN nothing is saved',
      async (status) => {
        setPo({ ...draftPurchaseOrder, status })
        renderPage()
        unlockOrder()
        openEditor()
        fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '4' } })
        await advance(1000)
        expect(updateMutateAsync).not.toHaveBeenCalled()
        expect(toast.success).not.toHaveBeenCalled()
      },
    )

    it.each(['SENT', 'PARTIAL'])(
      'WHEN the unlocked order is %s and the quantity goes below the received amount THEN it is rejected with a hint',
      async (status) => {
        setPo({
          ...draftPurchaseOrder,
          status,
          items: [{ ...draftPurchaseOrder.items[0], quantity: 10, quantity_received: 5 }],
        })
        renderPage()
        unlockOrder()
        fireEvent.click(screen.getByRole('button', { name: '10' }))
        fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '2' } })
        await advance(1000)
        fireEvent.keyDown(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { key: 'Enter' })
        await advance(1000)
        expect(toast.error).toHaveBeenCalledTimes(1)
        expect(toast.error).toHaveBeenCalledWith(detail.toast.invalidQuantity, {
          description: 'Menge kann nicht unter 5 (bereits empfangen) reduziert werden',
        })
        expect(updateMutateAsync).not.toHaveBeenCalled()
      },
    )
  })

  describe('locked after sending', () => {
    it.each(['SENT', 'PARTIAL'])(
      'WHEN the order is %s THEN quick add and the quantity button are locked behind "Bestellung ändern"',
      (status) => {
        setPo({ ...draftPurchaseOrder, status })
        renderPage()

        expect(screen.queryByPlaceholderText(detail.searchPartsPlaceholder)).not.toBeInTheDocument()
        expect(screen.queryByRole('button', { name: '1' })).not.toBeInTheDocument()
        expect(screen.getByRole('button', { name: detail.editOrder })).toBeInTheDocument()
      },
    )

    it('WHEN the user confirms the vendor warning THEN quick add and the quantity button unlock', () => {
      setPo({ ...draftPurchaseOrder, status: 'SENT' })
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: detail.editOrder }))
      const dialog = within(screen.getByRole('alertdialog'))
      expect(dialog.getByText(detail.editOrderConfirm.warning)).toBeInTheDocument()
      expect(screen.queryByPlaceholderText(detail.searchPartsPlaceholder)).not.toBeInTheDocument()
      fireEvent.click(dialog.getByRole('button', { name: detail.editOrderConfirm.confirm }))

      expect(screen.getByPlaceholderText(detail.searchPartsPlaceholder)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: detail.editOrder })).not.toBeInTheDocument()
    })

    it('WHEN the user cancels the vendor warning THEN the order stays locked', () => {
      setPo({ ...draftPurchaseOrder, status: 'SENT' })
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: detail.editOrder }))
      fireEvent.click(
        within(screen.getByRole('alertdialog')).getByRole('button', { name: deFinance.actions.cancel }),
      )

      expect(screen.queryByPlaceholderText(detail.searchPartsPlaceholder)).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: detail.editOrder })).toBeInTheDocument()
    })

    it('WHEN the order is COMPLETED THEN it is read-only without quick add, edit action or quantity button', () => {
      setPo({
        ...draftPurchaseOrder,
        status: 'COMPLETED',
        items: [{ ...draftPurchaseOrder.items[0], quantity: 12, quantity_received: 12 }],
      })
      renderPage()

      expect(screen.getAllByText(deEnums.status.COMPLETED, { exact: true })).toHaveLength(1)
      expect(screen.queryByTestId('po-read-only-note')).not.toBeInTheDocument()
      expect(screen.queryByPlaceholderText(detail.searchPartsPlaceholder)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: detail.editOrder })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: '12' })).not.toBeInTheDocument()
      expect(within(rowFor('BRK-001')).getByText('12', { selector: 'span' })).toBeInTheDocument()
    })

    it('WHEN a sent order is locked THEN its lines show no delete icon', () => {
      setPo({ ...draftPurchaseOrder, status: 'SENT' })
      renderPage()

      expect(
        within(rowFor('BRK-001')).queryByRole('button', { name: new RegExp(detail.deleteItem) }),
      ).not.toBeInTheDocument()
    })
  })

  describe('mark as sent', () => {
    it('shows the promise toast with the three messages', async () => {
      renderPage()
      await choose('status', deFinance.actions.markAsSent)
      await act(async () => {
        await Promise.resolve()
      })
      expect(markAsSentAsync).toHaveBeenCalledWith('po-1')
      expect(toast.promise).toHaveBeenCalledWith(expect.any(Promise), {
        loading: detail.toast.markingSent,
        success: detail.toast.markedSent,
        error: detail.toast.markSentFailed,
      })
      expect(updateMutateAsync).not.toHaveBeenCalled()
    })

    it('does not flush an invalid pending quantity', async () => {
      renderPage()
      openEditor()
      fireEvent.change(screen.getByRole('textbox', { name: 'Menge BRK-001' }), { target: { value: '0' } })
      await choose('status', deFinance.actions.markAsSent)
      await act(async () => {
        await Promise.resolve()
      })
      expect(updateMutateAsync).not.toHaveBeenCalled()
      expect(markAsSentAsync).toHaveBeenCalledWith('po-1')
    })

    it('disables the button while the mutation is pending', () => {
      asMock(purchaseOrderApi.useMarkPOSent).mockReturnValue({
        mutateAsync: markAsSentAsync,
        isPending: true,
      })
      renderPage()
      openMenu('status')
      expect(screen.getByRole('menuitem', { name: deFinance.actions.markAsSent })).toHaveAttribute('aria-disabled', 'true')
    })
  })

  describe('quick add', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      setInventory([boschPart], [otherBrandPart])
    })

    const typeSearch = async (value: string) => {
      fireEvent.focus(searchInput())
      fireEvent.change(searchInput(), { target: { value } })
      await advance(300)
    }

    it('starts with the quantity and add button disabled and no suggestions', () => {
      renderPage()
      expect(qtyInput()).toBeDisabled()
      expect(addButton()).toBeDisabled()
      expect(screen.queryByText(detail.partsGroup)).not.toBeInTheDocument()
    })

    it('queries the inventory with the trimmed, debounced search and lists only vendor-brand parts', async () => {
      renderPage()
      fireEvent.focus(searchInput())
      fireEvent.change(searchInput(), { target: { value: '  brk ' } })
      await advance(200)
      expect(screen.queryByText(detail.partsGroup)).not.toBeInTheDocument()
      await advance(100)

      expect(inventoryApi.useInventory).toHaveBeenCalledWith(
        { search: 'brk', pageSize: 20, vendorId: draftPurchaseOrder.vendor_id },
        { enabled: true },
      )
      expect(screen.getByText(detail.partsGroup)).toBeInTheDocument()
      expect(screen.getByText('BRK-002')).toBeInTheDocument()
      expect(screen.getByText(/25,00/)).toBeInTheDocument()
      expect(screen.getByText('Bestand: 4')).toBeInTheDocument()
    })

    it('offers parts of other brands with the vendor that supplies them (AUT-4351)', async () => {
      renderPage()
      await typeSearch('oth')
      expect(inventoryApi.useInventory).toHaveBeenCalledWith(
        { search: 'oth', pageSize: 5, notVendorId: draftPurchaseOrder.vendor_id },
        { enabled: true },
      )
      const other = screen.getByTestId('po-other-brand-suggestion')
      expect(within(other).getByText('OTH-009')).toBeInTheDocument()
      expect(screen.getByText(detail.otherBrandsGroup)).toBeInTheDocument()
      expect(other).toHaveTextContent(/Bestellbar bei Other Supplies/)
      fireEvent.click(other)
      expect(qtyInput()).toBeEnabled()
    })

    it('warns before adding a part of another brand and adds it once confirmed (AUT-4351)', async () => {
      addMutate.mockImplementation((input: { confirmOtherBrands?: boolean }, options: { onError: (error: Error) => void }) => {
        if (!input.confirmOtherBrands) options.onError(Object.assign(new Error('refused'), {
        status: 400,
        data: { code: 'VENDOR_BRAND_NOT_SUPPORTED', vendorName: 'Bosch Automotive', brandName: 'Other', itemNo: 'OTH-009' },
      }))
      })
      renderPage()
      await typeSearch('oth')
      fireEvent.click(screen.getByTestId('po-other-brand-suggestion'))
      fireEvent.click(addButton())
      const dialog = screen.getByRole('alertdialog')
      expect(dialog).toHaveTextContent(/Bosch Automotive.*Other.*OTH-009/)
      fireEvent.click(within(dialog).getByRole('button', { name: deFinance.otherBrand.confirm }))
      expect(addMutate).toHaveBeenLastCalledWith(expect.objectContaining({ orderId: 'po-1', confirmOtherBrands: true }), expect.any(Object))
    })

    it('says so when no vendor supplies the other brand', async () => {
      setInventory([boschPart], [{ ...otherBrandPart, brand_vendors: [] }])
      renderPage()
      await typeSearch('oth')
      expect(screen.getByTestId('po-other-brand-suggestion')).toHaveTextContent('Marke Other nicht hinterlegt')
    })

    it('shows the first supplier and the count of further suppliers of the other brand', async () => {
      setInventory([boschPart], [{
        ...otherBrandPart,
        brand_vendors: [{ id: 'v-a', name: 'Alpha' }, { id: 'v-b', name: 'Beta' }, { id: 'v-c', name: 'Gamma' }],
      }])
      renderPage()
      await typeSearch('oth')
      expect(screen.getByTestId('po-other-brand-suggestion')).toHaveTextContent('Bestellbar bei Alpha +2')
    })

    it('shows the open on-order quantity in the suggestion and warns with a link after picking the part (AUT-1576)', async () => {
      setInventory([
        {
          ...boschPart,
          quantity_on_order: 4,
          on_order_sources: [
            { kind: 'PURCHASE_ORDER', id: 'po-2', number: 'PO-2026-0002', quantity: 4, partner_name: 'Bosch' },
          ],
        },
      ])
      renderPage()
      await typeSearch('brk')
      expect(screen.getByText('4 bestellt')).toBeInTheDocument()

      fireEvent.click(screen.getByText('BRK-002'))

      const hint = screen.getByTestId('po-already-ordered-hint')
      expect(within(hint).getByRole('link')).toHaveTextContent('Bereits 4 Stk. bei Bosch bestellt (PO-2026-0002)')
      expect(within(hint).getByRole('link')).toHaveAttribute('href', '/purchase-orders/po-2')
    })

    it('suggests the supplier number and last price of the picked part (AUT-3712)', async () => {
      vi.spyOn(vendorsApi, 'useVendorArticles').mockReturnValue({
        data: [{ id: 'va-1', vendor_article_no: 'BP-1', last_cost: '12.5' }],
      } as never)
      setInventory([boschPart])
      renderPage()
      await typeSearch('brk')

      fireEvent.click(screen.getByText(boschPart.sku))

      expect(screen.getByTestId('po-supplier-article-hint')).toHaveTextContent(/Lieferanten-Nr\. BP-1 · Letzter EK .*12,50/)
    })

    it('shows no on-order text or warning for a part without open orders (AUT-1576)', async () => {
      renderPage()
      await typeSearch('brk')
      expect(screen.queryByText(/bestellt/)).not.toBeInTheDocument()

      fireEvent.click(screen.getByText('BRK-002'))

      expect(screen.queryByTestId('po-already-ordered-hint')).not.toBeInTheDocument()
    })

    it('shows the no-parts message when no suggestion matches the vendor brands', async () => {
      setInventory([], [])
      renderPage()
      await typeSearch('oth')
      expect(screen.getByText(detail.noPartsForBrands)).toBeInTheDocument()
    })

    it('shows the no-brands hint with link above the parts when the vendor has no brands (AUT-2583)', async () => {
      setInventory([boschPart], [otherBrandPart])
      setPo({ ...draftPurchaseOrder, vendor: { ...draftPurchaseOrder.vendor, supportedBrands: [] } })
      renderPage()
      await typeSearch('oth')
      const hint = screen.getByTestId('po-no-vendor-brands-hint')
      expect(hint).toHaveTextContent('Für Bosch Automotive sind noch keine Marken hinterlegt.')
      expect(within(hint).getByRole('link', { name: 'Marken am Lieferanten zuordnen' })).toHaveAttribute(
        'href',
        `/vendors/${draftPurchaseOrder.vendor_id}?tab=brands`,
      )
      expect(screen.getAllByTestId('po-no-vendor-brands-hint')).toHaveLength(1)
      // AUT-4351: not restricted, so every part is searched and none is an "other brand".
      expect(inventoryApi.useInventory).toHaveBeenCalledWith({ search: 'oth', pageSize: 20, vendorId: undefined }, { enabled: true })
      expect(screen.getByText('BRK-002')).toBeInTheDocument()
      expect(screen.queryByTestId('po-other-brand-suggestion')).not.toBeInTheDocument()
    })

    it('shows the hint with link in the empty state when the vendor has no brands (AUT-2583)', async () => {
      setInventory([], [])
      setPo({ ...draftPurchaseOrder, vendor: { ...draftPurchaseOrder.vendor, supportedBrands: [] } })
      renderPage()
      await typeSearch('brk')
      expect(screen.getByTestId('po-no-vendor-brands-hint')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Marken am Lieferanten zuordnen' })).toBeInTheDocument()
    })

    it('shows no no-brands hint when the vendor has brands (AUT-2583)', async () => {
      setInventory([], [otherBrandPart])
      renderPage()
      await typeSearch('oth')
      expect(screen.queryByTestId('po-no-vendor-brands-hint')).not.toBeInTheDocument()
    })

    it('stages a clicked suggestion, resets the quantity and hides the suggestions', async () => {
      renderPage()
      await typeSearch('brk')
      fireEvent.click(screen.getByText('BRK-002'))

      expect(searchInput()).toHaveValue('BRK-002 · Brake disc')
      expect(qtyInput()).toBeEnabled()
      expect(qtyInput()).toHaveValue('1')
      expect(addButton()).toBeEnabled()
      expect(screen.queryByText(detail.partsGroup)).not.toBeInTheDocument()
    })

    it('stages the first suggestion on Enter and ignores other keys', async () => {
      renderPage()
      await typeSearch('brk')
      fireEvent.keyDown(searchInput(), { key: 'a' })
      expect(qtyInput()).toBeDisabled()
      fireEvent.keyDown(searchInput(), { key: 'Enter' })
      expect(searchInput()).toHaveValue('BRK-002 · Brake disc')
      expect(qtyInput()).toBeEnabled()
    })

    it('does nothing on Enter without a suggestion', async () => {
      setInventory([])
      renderPage()
      await typeSearch('zzz')
      fireEvent.keyDown(searchInput(), { key: 'Enter' })
      expect(qtyInput()).toBeDisabled()
    })

    it('un-stages the part when the search text is edited', async () => {
      renderPage()
      await typeSearch('brk')
      fireEvent.keyDown(searchInput(), { key: 'Enter' })
      fireEvent.change(searchInput(), { target: { value: 'x' } })
      expect(qtyInput()).toBeDisabled()
    })

    it('adds a new line with the staged part price and clears the quick entry', async () => {
      succeedWith(addMutate)
      renderPage()
      await typeSearch('brk')
      fireEvent.keyDown(searchInput(), { key: 'Enter' })
      fireEvent.change(qtyInput(), { target: { value: '3' } })
      fireEvent.click(addButton())

      expect(addMutate).toHaveBeenCalledWith(
        { orderId: 'po-1', items: [{ catalogItemId: 'catalog-2', quantity: 3, unitCost: 25 }] },
        expect.any(Object),
      )
      expect(toast.success).toHaveBeenCalledWith(detail.toast.itemAdded)
      expect(searchInput()).toHaveValue('')
      expect(qtyInput()).toHaveValue('1')
      expect(qtyInput()).toBeDisabled()
    })

    it('prefers the vendor price over the catalog cost and never sends the retail price', async () => {
      setInventory([{ ...boschPart, vendor_costs: [{ vendor_id: 'vendor-1', last_cost: 17 }] }])
      succeedWith(addMutate)
      renderPage()
      await typeSearch('brk')
      expect(screen.getByText(/^EK .*17,00/)).toBeInTheDocument()
      fireEvent.keyDown(searchInput(), { key: 'Enter' })
      fireEvent.click(addButton())
      expect(addMutate).toHaveBeenCalledWith(
        { orderId: 'po-1', items: [{ catalogItemId: 'catalog-2', quantity: 1, unitCost: 17 }] },
        expect.any(Object),
      )
    })

    it('adds a part without any purchase cost as an unpriced line, never at retail price', async () => {
      setInventory([{ ...boschPart, cost_price: null }])
      succeedWith(addMutate)
      renderPage()
      await typeSearch('brk')
      expect(screen.getByText(detail.unitCostMissing)).toBeInTheDocument()
      fireEvent.keyDown(searchInput(), { key: 'Enter' })
      fireEvent.click(addButton())
      expect(addMutate).toHaveBeenCalledWith(
        { orderId: 'po-1', items: [{ catalogItemId: 'catalog-2', quantity: 1 }] },
        expect.any(Object),
      )
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('confirms on Enter in the quantity field', async () => {
      renderPage()
      await typeSearch('brk')
      fireEvent.keyDown(searchInput(), { key: 'Enter' })
      fireEvent.keyDown(qtyInput(), { key: 'Enter' })
      expect(addMutate).toHaveBeenCalledTimes(1)
    })

    it('keeps the entry and reports a failed add', async () => {
      failWith(addMutate)
      renderPage()
      await typeSearch('brk')
      fireEvent.keyDown(searchInput(), { key: 'Enter' })
      fireEvent.click(addButton())

      expect(toast.error).toHaveBeenCalledWith(detail.toast.addItemFailed)
      expect(searchInput()).toHaveValue('BRK-002 · Brake disc')
    })

    it.each(['0', 'abc', '-2', ''])('WHEN the quantity "%s" is entered THEN a message shows at the field and nothing is sent', async (value) => {
      renderPage()
      await typeSearch('brk')
      fireEvent.keyDown(searchInput(), { key: 'Enter' })
      fireEvent.change(qtyInput(), { target: { value } })
      fireEvent.click(addButton())

      expect(qtyInput()).toHaveAccessibleDescription(detail.quantityInvalid)
      expect(addMutate).not.toHaveBeenCalled()
      expect(updateMutate).not.toHaveBeenCalled()
    })

    it('merges into an existing line, flashes it and clears the quick entry', async () => {
      setInventory([mergePart])
      succeedWith(updateMutate)
      renderPage()
      await typeSearch('brk')
      fireEvent.keyDown(searchInput(), { key: 'Enter' })
      fireEvent.change(qtyInput(), { target: { value: '2' } })
      fireEvent.click(addButton())

      expect(updateMutate).toHaveBeenCalledWith(
        { orderId: 'po-1', itemId: 'item-1', updates: { quantity: 3 } },
        expect.any(Object),
      )
      expect(addMutate).not.toHaveBeenCalled()
      expect(toast.success).toHaveBeenCalledWith('Menge auf 3 aktualisiert')
      expect(searchInput()).toHaveValue('')
      expect(rowFor('BRK-001')).toHaveClass('bg-info/10')

      await advance(500)
      expect(rowFor('BRK-001')).not.toHaveClass('bg-info/10')
    })

    it('keeps the entry and reports a failed merge', async () => {
      setInventory([mergePart])
      failWith(updateMutate)
      renderPage()
      await typeSearch('brk')
      fireEvent.keyDown(searchInput(), { key: 'Enter' })
      fireEvent.click(addButton())

      expect(toast.error).toHaveBeenCalledWith(detail.toast.updateItemFailed)
      expect(rowFor('BRK-001')).not.toHaveClass('bg-info/10')
    })

    it('shows an ellipsis and disables the button while an add is pending', async () => {
      asMock(purchaseOrderApi.useAddPOItems).mockReturnValue({ mutate: addMutate, isPending: true })
      renderPage()
      await typeSearch('brk')
      fireEvent.keyDown(searchInput(), { key: 'Enter' })
      const button = screen.getByRole('button', { name: '...' })
      expect(button).toBeDisabled()
    })
  })

  describe('receive goods dialog', () => {
    beforeEach(() => {
      setPo({
        ...draftPurchaseOrder,
        status: 'PARTIAL',
        items: [
          draftPurchaseOrder.items[0],
          {
            id: 'item-2',
            catalog_item_id: 'catalog-5',
            catalog_item: { sku: 'FIL-005', name: 'Filter' },
            quantity: 5,
            quantity_received: 5,
            unit_cost: '4.00',
          },
        ],
      })
    })

    const openDialog = () => {
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: deFinance.actions.receiveGoods }))
      return within(screen.getByRole('dialog'))
    }
    /** On a completed order receiving is no longer the next step: it stands in "⋯". */
    const openDialogFromMenu = async () => {
      renderPage()
      await choose('more', deFinance.actions.receiveGoods)
      return within(screen.getByRole('dialog'))
    }

    describe('AUT-3298: damaged and wrong parts at receipt', () => {
      const text = deFinance.supplierReturns.receive
      const complain = () => {
        setPo({ ...draftPurchaseOrder, status: 'PARTIAL', items: [{ ...draftPurchaseOrder.items[0], quantity: 4 }] })
        const dialog = openDialog()
        fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '4' } })
        fireEvent.click(dialog.getByRole('button', { name: text.complainNamed.replace('{{item}}', 'BRK-001') }))
        return dialog
      }
      const complained = () => screen.getByLabelText(text.quantityNamed.replace('{{item}}', 'BRK-001'))
      const confirm = () => screen.getByRole('button', { name: deFinance.actions.confirmReceipt })

      it('WHEN 1 of 4 delivered is damaged THEN 3 are booked and 1 is complained', () => {
        complain()
        fireEvent.change(complained(), { target: { value: '1' } })
        fireEvent.click(confirm())
        expect(receiveMutate.mock.calls[0][0]).toMatchObject({
          items: [{ itemId: 'item-1', quantity: 3 }],
          complaints: [{ itemId: 'item-1', quantity: 1, reason: 'DAMAGED', keepOpen: true }],
        })
      })

      it('WHEN the delivery has another price and all units are damaged THEN the complaint carries that price', () => {
        const dialog = complain()
        fireEvent.change(dialog.getByRole('textbox', { name: /^EK / }), { target: { value: '12,50' } })
        fireEvent.change(complained(), { target: { value: '4' } })
        fireEvent.click(confirm())
        expect(receiveMutate.mock.calls[0][0]).toMatchObject({ items: [], complaints: [{ itemId: 'item-1', quantity: 4, unitCost: 12.5 }] })
      })

      it('WHEN more is complained than delivered THEN nothing is booked and the field says why', () => {
        const dialog = complain()
        fireEvent.change(complained(), { target: { value: '5' } })
        expect(dialog.getByRole('alert')).toHaveTextContent(text.quantityError)
        fireEvent.click(confirm())
        expect(receiveMutate).not.toHaveBeenCalled()
      })

      it('WHEN only a wrong part arrived THEN it is sent by part number without order lines', () => {
        const dialog = openDialog()
        fireEvent.click(dialog.getByRole('button', { name: text.addWrong }))
        fireEvent.change(dialog.getByLabelText(text.partNumberNamed.replace('{{number}}', '1')), { target: { value: 'XY-9' } })
        fireEvent.click(confirm())
        expect(receiveMutate.mock.calls[0][0]).toMatchObject({
          items: [],
          wrongParts: [{ partNumber: 'XY-9', quantity: 1 }],
        })
      })
    })

    it('AUT-2644: names the warehouse under each line and gives the dialog no part links', () => {
      setLocations([warehouse('wh-parts', 'WH-VIE-01', 'Teilelager')])
      const dialog = openDialog()
      expect(dialog.getByTestId('receive-target')).toHaveTextContent('→ Teilelager')
      expect(dialog.queryByRole('link', { name: 'BRK-001' })).not.toBeInTheDocument()
      expect(dialog.getByText('BRK-001')).toHaveClass('whitespace-nowrap')
    })

    describe('AUT-3292: surplus on a full line', () => {
      const line = draftPurchaseOrder.items[0]
      const full = { ...line, id: 'item-full', catalog_item: { sku: 'OF-100', name: 'Oil filter' }, quantity: 4, quantity_received: 4 }
      const job = { status: 'ORDERED', toteCode: 'W-01', workshopOrderId: 'wo-1', workshopOrderNumber: 'WO-1', plate: null, scheduledStartAt: null }
      const acceptOption = () => screen.getByRole('radio', { name: detail.receiveDialog.overDelivery.accept })

      it('WHEN full lines are shown and a surplus is accepted THEN it is sent with ACCEPT', () => {
        setPo({ ...draftPurchaseOrder, status: 'PARTIAL', items: [line, full] })
        succeedWith(receiveMutate)
        const dialog = openDialog()
        expect(dialog.queryByText('OF-100')).not.toBeInTheDocument()

        fireEvent.click(dialog.getByRole('button', { name: detail.receiveDialog.showFull }))
        fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge OF-100/ }), { target: { value: '2' } })
        // Nothing is open on the line, so there is nothing a return could book.
        expect(dialog.queryByRole('radio', { name: detail.receiveDialog.overDelivery.reject })).not.toBeInTheDocument()
        fireEvent.click(acceptOption())
        // A filled line stays in sight when the full lines are hidden again.
        fireEvent.click(dialog.getByRole('button', { name: detail.receiveDialog.hideFull }))
        expect(dialog.getByRole('textbox', { name: /Empfangsmenge OF-100/ })).toHaveValue('2')
        fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))

        expect(receiveMutate.mock.calls[0][0].items).toEqual([{ itemId: 'item-full', quantity: 2, overDelivery: 'ACCEPT' }])
      })

      it('WHEN the order is completed THEN its full lines are listed at once, targeting the warehouse', async () => {
        setPo({ ...draftPurchaseOrder, status: 'COMPLETED', items: [{ ...full, job_reservation: job }] })
        const dialog = await openDialogFromMenu()

        expect(dialog.getByRole('textbox', { name: /Empfangsmenge OF-100/ })).toBeInTheDocument()
        expect(dialog.getByTestId('receive-target')).toHaveTextContent('→ Teilelager')
        expect(dialog.queryByRole('button', { name: detail.receiveDialog.showFull })).not.toBeInTheDocument()
        expect(dialog.queryByRole('button', { name: detail.receiveDialog.receiveAll })).not.toBeInTheDocument()
        expect(dialog.getByTestId('disabled-reason')).toHaveTextContent(detail.receiveDialog.quantityRequired)
      })

      it('WHEN a full line is complained about THEN only a surplus is offered and nothing else is booked', async () => {
        setPo({ ...draftPurchaseOrder, status: 'COMPLETED', items: [full] })
        succeedWith(receiveMutate)
        const dialog = await openDialogFromMenu()
        fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge OF-100/ }), { target: { value: '1' } })
        fireEvent.click(dialog.getByRole('button', { name: /Reklamieren: OF-100/ }))
        fireEvent.change(dialog.getByRole('textbox', { name: /Betroffene Menge: OF-100/ }), { target: { value: '1' } })
        fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))

        expect(receiveMutate.mock.calls[0][0]).toMatchObject({
          items: [],
          complaints: [{ itemId: 'item-full', quantity: 1, reason: 'SURPLUS', keepOpen: false }],
        })
      })

      it('WHEN a job line gets more than ordered and it is accepted THEN the dialog says the extra goes to free stock', () => {
        setPo({ ...draftPurchaseOrder, status: 'SENT', items: [{ ...full, quantity_received: 0, job_reservation: job }] })
        const dialog = openDialog()
        fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge OF-100/ }), { target: { value: '5' } })
        expect(dialog.queryByText(detail.receiveDialog.overDelivery.toStock)).not.toBeInTheDocument()

        fireEvent.click(acceptOption())
        expect(dialog.getByText(detail.receiveDialog.overDelivery.toStock)).toBeInTheDocument()
      })
    })

    it('lists only lines with a remaining quantity', () => {
      const dialog = openDialog()
      expect(dialog.getByText('Wareneingang für PO-2026-0001')).toBeInTheDocument()
      expect(dialog.getByText('BRK-001')).toBeInTheDocument()
      expect(dialog.queryByText('FIL-005')).not.toBeInTheDocument()
    })

    it('does nothing when no quantity is entered', () => {
      const dialog = openDialog()
      fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))
      expect(receiveMutate).not.toHaveBeenCalled()
    })

    describe('AUT-3300: scan or search a part', () => {
      beforeEach(() => {
        setPo({
          ...draftPurchaseOrder,
          status: 'PARTIAL',
          items: [
            {
              id: 'item-1',
              catalog_item_id: 'catalog-1',
              catalog_item: { sku: 'BRK-001', name: 'Brake pads', ean: '4006633000017' },
              quantity: 5,
              quantity_received: 0,
              unit_cost: '10.00',
            },
            {
              id: 'item-2',
              catalog_item_id: 'catalog-2',
              catalog_item: { sku: '04E-115 561', name: 'Oil filter' },
              quantity: 2,
              quantity_received: 0,
              unit_cost: '4.00',
            },
          ],
        })
      })

      const scanField = (dialog: ReturnType<typeof openDialog>) =>
        dialog.getByRole('textbox', { name: detail.receiveDialog.scanLabel })
      const scan = (dialog: ReturnType<typeof openDialog>, code: string) => {
        fireEvent.change(scanField(dialog), { target: { value: code } })
        fireEvent.keyDown(scanField(dialog), { key: 'Enter' })
      }
      const quantityOf = (dialog: ReturnType<typeof openDialog>, sku: string) =>
        dialog.getByRole('textbox', { name: new RegExp(`Empfangsmenge ${sku}`) })

      it('WHEN the dialog opens THEN the cursor is in the scan field', () => {
        const dialog = openDialog()
        expect(scanField(dialog)).toHaveFocus()
      })

      it('WHEN a part number is scanned twice THEN that line counts to 2 and the field is empty again', () => {
        const dialog = openDialog()
        scan(dialog, 'BRK-001')
        scan(dialog, 'brk001')
        expect(quantityOf(dialog, 'BRK-001')).toHaveValue('2')
        expect(quantityOf(dialog, '04E-115 561')).toHaveValue('')
        expect(scanField(dialog)).toHaveValue('')
        expect(scanField(dialog)).toHaveFocus()
        expect(dialog.getByTestId('receive-scan-message')).toHaveTextContent('BRK-001: 2')
      })

      it('WHEN an EAN is scanned THEN the line of that part counts 1 up', () => {
        const dialog = openDialog()
        scan(dialog, '4006633000017')
        expect(quantityOf(dialog, 'BRK-001')).toHaveValue('1')
      })

      it('WHEN a scan counts past the open quantity THEN the over-delivery choice appears', () => {
        const dialog = openDialog()
        for (let i = 0; i < 3; i += 1) scan(dialog, '04E115561')
        expect(dialog.getByTestId('over-delivery-item-2')).toBeInTheDocument()
      })

      it('WHEN an unknown code is scanned THEN it is named and no quantity changes', () => {
        const dialog = openDialog()
        scan(dialog, '9999999999999')
        expect(dialog.getByRole('alert')).toHaveTextContent('Nicht gefunden: 9999999999999')
        expect(quantityOf(dialog, 'BRK-001')).toHaveValue('')
      })

      it('WHEN the code is only part of another part number THEN it is named and the next scan replaces it', () => {
        const dialog = openDialog()
        scan(dialog, 'BRK-00')
        expect(dialog.getByRole('alert')).toHaveTextContent('Nicht gefunden: BRK-00')
        const field = scanField(dialog) as HTMLInputElement
        // The typed search keeps its filter; the selected text is what the next scan overwrites.
        expect(field).toHaveValue('BRK-00')
        expect([field.selectionStart, field.selectionEnd]).toEqual([0, 'BRK-00'.length])
        scan(dialog, 'BRK-001')
        expect(quantityOf(dialog, 'BRK-001')).toHaveValue('1')
        expect(field).toHaveValue('')
      })

      it('WHEN 1 of 2 scanned units is damaged THEN 1 is booked and 1 is complained', () => {
        const dialog = openDialog()
        scan(dialog, 'BRK-001')
        scan(dialog, 'BRK-001')
        const text = deFinance.supplierReturns.receive
        fireEvent.click(dialog.getByRole('button', { name: text.complainNamed.replace('{{item}}', 'BRK-001') }))
        fireEvent.change(dialog.getByLabelText(text.quantityNamed.replace('{{item}}', 'BRK-001')), { target: { value: '1' } })
        fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))
        expect(receiveMutate.mock.calls[0][0]).toMatchObject({
          items: [{ itemId: 'item-1', quantity: 1 }],
          complaints: [{ itemId: 'item-1', quantity: 1, reason: 'DAMAGED' }],
        })
      })

      it('WHEN a fully received part is scanned THEN the dialog says it is complete', () => {
        setPo({
          ...draftPurchaseOrder,
          status: 'PARTIAL',
          items: [
            { id: 'done', catalog_item_id: 'c', catalog_item: { sku: 'DONE-1', name: 'Done' }, quantity: 1, quantity_received: 1, unit_cost: '1.00' },
            { id: 'open', catalog_item_id: 'd', catalog_item: { sku: 'OPEN-1', name: 'Open' }, quantity: 1, quantity_received: 0, unit_cost: '1.00' },
          ],
        })
        const dialog = openDialog()
        scan(dialog, 'DONE-1')
        expect(dialog.getByRole('alert')).toHaveTextContent('DONE-1: schon vollständig')
      })

      it('WHEN the lines are searched THEN only matches show and entered quantities stay', () => {
        const dialog = openDialog()
        fireEvent.change(quantityOf(dialog, '04E-115 561'), { target: { value: '2' } })
        fireEvent.change(scanField(dialog), { target: { value: 'brake' } })
        expect(dialog.queryByText('04E-115 561')).not.toBeInTheDocument()
        expect(dialog.getByText('BRK-001')).toBeInTheDocument()
        fireEvent.change(scanField(dialog), { target: { value: 'nothing' } })
        expect(dialog.getByText(detail.receiveDialog.noMatch)).toBeInTheDocument()
        fireEvent.change(scanField(dialog), { target: { value: '' } })
        expect(quantityOf(dialog, '04E-115 561')).toHaveValue('2')
      })

      it('WHEN parts have a default bin THEN the line names it and the receipt books there', () => {
        setLocations([warehouse('wh-parts', 'WH-VIE-01', 'Teilelager')])
        deliveryTargetsMock.data = {
          warehouses: [{ warehouseId: 'wh-parts', generalBinCode: 'WH-VIE-01-GEN' }],
          bins: [{ catalogItemId: 'catalog-1', warehouseId: 'wh-parts', locationId: 'bin-a01', code: 'A-01-03' }],
        }
        succeedWith(receiveMutate)
        const dialog = openDialog()
        const targets = dialog.getAllByTestId('receive-target')
        expect(targets[0]).toHaveTextContent('→ Fach A-01-03 · Teilelager')
        expect(targets[1]).toHaveTextContent('→ Fach WH-VIE-01-GEN · Teilelager')
        scan(dialog, 'BRK-001')
        scan(dialog, '04E115561')
        fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))
        expect(receiveMutate.mock.calls[0][0].items).toEqual([
          { itemId: 'item-1', quantity: 1, locationId: 'bin-a01' },
          { itemId: 'item-2', quantity: 1 },
        ])
      })
    })

    it('submits the positive quantities, shows a success toast and closes on success', () => {
      succeedWith(receiveMutate)
      const dialog = openDialog()
      fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })
      fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))

      expect(receiveMutate).toHaveBeenCalledWith(
        {
          orderId: 'po-1',
          items: [{ itemId: 'item-1', quantity: 1 }],
          receivedOn: todayInputValue(),
          idempotencyKey: expect.any(String),
        },
        expect.any(Object),
      )
      expect(toast.success).toHaveBeenCalledWith(
        detail.toast.received,
        expect.objectContaining({
          action: expect.objectContaining({ label: detail.toast.createBill }),
        }),
      )
      const { action } = vi.mocked(toast.success).mock.calls[0][1] as unknown as { action: { onClick: () => void } }
      action.onClick()
      expect(navigateMock).toHaveBeenCalledWith('/purchase-bills/new?vendorId=vendor-1&poId=po-1')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    describe('AUT-3289: one booking per opened dialog', () => {
      const enterOne = (dialog: ReturnType<typeof openDialog>) =>
        fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })
      const confirmButton = (dialog: ReturnType<typeof openDialog>) =>
        dialog.getByRole('button', { name: deFinance.actions.confirmReceipt })
      const sentKey = (call: number) => receiveMutate.mock.calls[call][0].idempotencyKey as string

      it('WHEN confirm is clicked twice without a pause THEN one request is sent', () => {
        const dialog = openDialog()
        enterOne(dialog)
        fireEvent.click(confirmButton(dialog))
        fireEvent.click(confirmButton(dialog))
        expect(receiveMutate).toHaveBeenCalledTimes(1)
      })

      it('WHEN the answer is lost and confirm is clicked again THEN the same request and key are sent and success is shown', () => {
        receiveMutate.mockImplementationOnce((_vars, options) => options.onError(new TypeError('Failed to fetch')))
        const dialog = openDialog()
        enterOne(dialog)
        fireEvent.click(confirmButton(dialog))
        succeedWith(receiveMutate)
        fireEvent.click(confirmButton(dialog))

        expect(receiveMutate.mock.calls[1][0]).toEqual(receiveMutate.mock.calls[0][0])
        expect(toast.success).toHaveBeenCalledWith(detail.toast.received, expect.anything())
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })

      it('WHEN the order already shows the lost receipt THEN the repeat is still possible', () => {
        receiveMutate.mockImplementationOnce((_vars, options) => options.onError(new TypeError('Failed to fetch')))
        const dialog = openDialog()
        enterOne(dialog)
        setPo({
          ...draftPurchaseOrder,
          status: 'PARTIAL',
          items: [{ ...draftPurchaseOrder.items[0], quantity_received: 1 }],
        })
        fireEvent.click(confirmButton(dialog))

        expect(confirmButton(dialog)).toBeEnabled()
        fireEvent.click(confirmButton(dialog))
        expect(receiveMutate.mock.calls[1][0]).toEqual(receiveMutate.mock.calls[0][0])
      })

      it('AUT-3292: WHEN the refreshed line is already full THEN the repeat asks for no surplus decision', () => {
        receiveMutate.mockImplementationOnce((_vars, options) => options.onError(new TypeError('Failed to fetch')))
        const dialog = openDialog()
        enterOne(dialog)
        setPo({
          ...draftPurchaseOrder,
          status: 'COMPLETED',
          items: [{ ...draftPurchaseOrder.items[0], quantity_received: 1 }],
        })
        fireEvent.click(confirmButton(dialog))

        expect(dialog.queryByTestId('over-delivery-item-1')).not.toBeInTheDocument()
        fireEvent.click(confirmButton(dialog))
        expect(receiveMutate.mock.calls[1][0]).toEqual(receiveMutate.mock.calls[0][0])
      })

      it('WHEN the dialog is opened again THEN it has a new key', () => {
        receiveMutate.mockImplementation((_vars, options) => options.onError(new TypeError('Failed to fetch')))
        const dialog = openDialog()
        enterOne(dialog)
        fireEvent.click(confirmButton(dialog))
        fireEvent.click(dialog.getByRole('button', { name: deCommon.actions.cancel }))
        fireEvent.click(screen.getByRole('button', { name: deFinance.actions.receiveGoods }))
        const reopened = within(screen.getByRole('dialog'))
        enterOne(reopened)
        fireEvent.click(confirmButton(reopened))

        expect(receiveMutate).toHaveBeenCalledTimes(2)
        expect(sentKey(1)).not.toBe(sentKey(0))
      })

      it.each(['de', 'en'] as const)('WHEN there is no network THEN the dialog says the receipt will be sent (%s)', async (language) => {
        asMock(purchaseOrderApi.useReceiveGoods).mockReturnValue({ mutate: receiveMutate, isPending: true, isPaused: true })
        await changeUiLanguage(language)
        renderPage()
        fireEvent.click(screen.getByRole('button', { name: language === 'de' ? deFinance.actions.receiveGoods : enFinance.actions.receiveGoods }))
        const dialog = within(screen.getByRole('dialog'))
        fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge|quantity/i }), { target: { value: '1' } })

        const texts = language === 'de' ? deFinance : enFinance
        expect(dialog.getByTestId('disabled-reason')).toHaveTextContent(texts.purchaseOrders.detail.receiveDialog.offlineQueued)
        await changeUiLanguage('de')
      })
    })

    describe('AUT-3311: closing the dialog empties the input', () => {
      const quantityField = (dialog: ReturnType<typeof openDialog>) => dialog.getByRole('textbox', { name: /Empfangsmenge/ })
      const noteField = (dialog: ReturnType<typeof openDialog>) => dialog.getByLabelText(detail.receiveDialog.deliveryNoteNumber)
      const priceField = (dialog: ReturnType<typeof openDialog>) => dialog.getByRole('textbox', { name: detail.receiveDialog.priceLabel.replace('{{item}}', 'BRK-001') })
      const enter = (dialog: ReturnType<typeof openDialog>) => {
        fireEvent.change(quantityField(dialog), { target: { value: '1' } })
        fireEvent.change(noteField(dialog), { target: { value: 'LS-1' } })
        fireEvent.change(priceField(dialog), { target: { value: '12,50' } })
      }
      const pressEscape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
      const reopen = () => {
        fireEvent.click(screen.getByRole('button', { name: deFinance.actions.receiveGoods }))
        return within(screen.getByRole('dialog'))
      }
      const expectEmpty = (dialog: ReturnType<typeof openDialog>) => {
        expect(quantityField(dialog)).toHaveValue('')
        expect(noteField(dialog)).toHaveValue('')
        expect(priceField(dialog)).toHaveValue('10')
        expect(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt })).toBeDisabled()
      }

      it('WHEN quantities are entered and Cancel is clicked THEN the dialog closes unasked and reopens empty', () => {
        const dialog = openDialog()
        enter(dialog)
        fireEvent.click(dialog.getByRole('button', { name: deCommon.actions.cancel }))

        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expectEmpty(reopen())
      })

      it('WHEN Escape is pressed with quantities and discarding is confirmed THEN the dialog reopens empty', () => {
        enter(openDialog())
        pressEscape()

        const question = within(screen.getByRole('alertdialog'))
        expect(question.getByText(deCommon.discardChanges.title)).toBeInTheDocument()
        fireEvent.click(question.getByRole('button', { name: deCommon.discardChanges.confirm }))

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expectEmpty(reopen())
      })

      it('WHEN the question is answered with keep editing THEN the input stays', () => {
        const dialog = openDialog()
        enter(dialog)
        pressEscape()
        fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: deCommon.discardChanges.keep }))

        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
        expect(quantityField(dialog)).toHaveValue('1')
        expect(noteField(dialog)).toHaveValue('LS-1')
      })

      it('WHEN Escape is pressed without quantities THEN the dialog closes without a question', () => {
        openDialog()
        pressEscape()

        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })

      it('WHEN the server refuses the receipt THEN the input stays', () => {
        receiveMutate.mockImplementationOnce((_vars, options) => options.onError(createHttpError('Bad request', 400, {})))
        const dialog = openDialog()
        enter(dialog)
        fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))

        expect(toast.error).toHaveBeenCalled()
        expect(quantityField(dialog)).toHaveValue('1')
        expect(noteField(dialog)).toHaveValue('LS-1')
      })
    })

    describe('AUT-3133: delivery note number booked before', () => {
      const alreadyBooked = createHttpError('Conflict', 409, {
        code: 'DELIVERY_NOTE_ALREADY_BOOKED',
        params: { reference: 'LS-1', quantity: '5', bookedAt: '2026-01-15T09:12:00.000Z', bookedBy: null },
      })

      it('WHEN the number is already booked THEN the earlier receipt is shown and a confirmation books', () => {
        receiveMutate.mockImplementationOnce((_vars, options) => options.onError(alreadyBooked))
        const dialog = openDialog()
        fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })
        fireEvent.change(dialog.getByLabelText(detail.receiveDialog.deliveryNoteNumber), { target: { value: 'LS-1' } })
        fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))

        expect(dialog.getByRole('alert')).toHaveTextContent(/LS-1 wurde schon gebucht: 15\.01\.2026.*Menge 5, von unbekannt/)
        expect(toast.error).not.toHaveBeenCalled()
        succeedWith(receiveMutate)
        fireEvent.click(dialog.getByRole('button', { name: deCommon.bookedDeliveryNote.confirm }))

        expect(receiveMutate.mock.calls[0][0]).not.toHaveProperty('confirmDuplicateDeliveryNote')
        expect(receiveMutate.mock.calls[1][0]).toMatchObject({ deliveryNoteNumber: 'LS-1', confirmDuplicateDeliveryNote: true })
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })
    })

    describe('AUT-3291: price per delivery', () => {
      const enterQuantity = (dialog: ReturnType<typeof openDialog>) =>
        fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })
      const priceField = (dialog: ReturnType<typeof openDialog>) => dialog.getByRole('textbox', { name: /^EK / })
      const confirm = (dialog: ReturnType<typeof openDialog>) =>
        fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))
      const sentLine = () => receiveMutate.mock.calls[0][0].items[0]

      it('WHEN the price of the delivery is changed THEN it is sent with the line', () => {
        const dialog = openDialog()
        enterQuantity(dialog)
        fireEvent.change(priceField(dialog), { target: { value: '12,50' } })
        confirm(dialog)
        expect(sentLine()).toEqual({ itemId: 'item-1', quantity: 1, unitCost: 12.5 })
      })

      it('WHEN the price field is emptied THEN the order price applies and none is sent', () => {
        const dialog = openDialog()
        enterQuantity(dialog)
        fireEvent.change(priceField(dialog), { target: { value: '' } })
        confirm(dialog)
        expect(sentLine()).toEqual({ itemId: 'item-1', quantity: 1 })
      })

      it('WHEN the price is unreadable THEN the receipt is blocked with a reason', () => {
        const dialog = openDialog()
        enterQuantity(dialog)
        fireEvent.change(priceField(dialog), { target: { value: '1,234' } })
        confirm(dialog)
        expect(receiveMutate).not.toHaveBeenCalled()
        expect(dialog.getByTestId('disabled-reason')).toHaveTextContent(detail.receiveDialog.priceCheck)
        expect(priceField(dialog)).toHaveAttribute('aria-invalid', 'true')
      })

      it('WHEN the line has no price THEN the field is empty and an entered one is sent', () => {
        setPo({
          ...draftPurchaseOrder,
          status: 'PARTIAL',
          items: [{ ...draftPurchaseOrder.items[0], quantity: 3, quantity_received: 1, unit_cost: null }],
        })
        const dialog = openDialog()
        expect(priceField(dialog)).toHaveValue('')
        expect(dialog.getByTestId('po-missing-cost-receive')).toBeInTheDocument()
        enterQuantity(dialog)
        fireEvent.change(priceField(dialog), { target: { value: '7' } })
        expect(dialog.queryByTestId('po-missing-cost-receive')).not.toBeInTheDocument()
        confirm(dialog)
        expect(sentLine()).toEqual({ itemId: 'item-1', quantity: 1, unitCost: 7 })
      })
    })

    it('sends delivery note, delivery date and note of the receipt', () => {
      succeedWith(receiveMutate)
      const dialog = openDialog()
      fireEvent.change(dialog.getByLabelText(detail.receiveDialog.deliveryNoteNumber), {
        target: { value: ' LS-4711 ' },
      })
      fireEvent.change(dialog.getByLabelText(detail.receiveDialog.receivedOn), {
        target: { value: '2020-01-15' },
      })
      fireEvent.change(dialog.getByLabelText(detail.receiveDialog.note), {
        target: { value: 'Karton beschädigt' },
      })
      fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })
      fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))

      expect(receiveMutate.mock.calls[0][0]).toEqual({
        orderId: 'po-1',
        items: [{ itemId: 'item-1', quantity: 1 }],
        deliveryNoteNumber: 'LS-4711',
        receivedOn: '2020-01-15',
        note: 'Karton beschädigt',
        idempotencyKey: expect.any(String),
      })
    })

    it('prefills the delivery date with today and leaves the delivery note empty', () => {
      const dialog = openDialog()
      expect(dialog.getByLabelText(detail.receiveDialog.receivedOn)).toHaveValue(todayInputValue().split('-').reverse().join('.'))
      expect(dialog.getByLabelText(detail.receiveDialog.deliveryNoteNumber)).toHaveValue('')
    })

    it('asks accept or return for a quantity above the rest and blocks the receipt until chosen', () => {
      const dialog = openDialog()
      fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '3' } })

      expect(dialog.getByText('2 Stück mehr als bestellt')).toBeInTheDocument()
      const confirm = dialog.getByRole('button', { name: deFinance.actions.confirmReceipt })
      expect(confirm).toBeDisabled()
      fireEvent.click(confirm)
      expect(receiveMutate).not.toHaveBeenCalled()
    })

    it.each([
      ['accept', 'ACCEPT'],
      ['reject', 'REJECT'],
    ] as const)('sends the %s decision with an over-delivery', (key, decision) => {
      succeedWith(receiveMutate)
      const dialog = openDialog()
      fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '3' } })
      fireEvent.click(dialog.getByRole('radio', { name: detail.receiveDialog.overDelivery[key] }))
      fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))

      expect(receiveMutate).toHaveBeenCalledWith(
        {
          orderId: 'po-1',
          items: [{ itemId: 'item-1', quantity: 3, overDelivery: decision }],
          receivedOn: todayInputValue(),
          idempotencyKey: expect.any(String),
        },
        expect.any(Object),
      )
    })

    it('names the open over-delivery decision under the disabled confirm button until one is picked', () => {
      const dialog = openDialog()
      fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '3' } })
      const confirm = dialog.getByRole('button', { name: deFinance.actions.confirmReceipt })
      const reason = dialog.getByTestId('disabled-reason')
      expect(confirm).toBeDisabled()
      expect(reason).toHaveTextContent(detail.receiveDialog.overDelivery.pickDecision)
      expect(confirm).toHaveAttribute('aria-describedby', reason.id)
      expect(confirm).not.toHaveAttribute('title')
      fireEvent.click(dialog.getByRole('radio', { name: detail.receiveDialog.overDelivery.accept }))
      expect(confirm).toBeEnabled()
      expect(dialog.queryByTestId('disabled-reason')).not.toBeInTheDocument()
    })

    it('sends no decision and asks for none when the quantity fits the rest', () => {
      succeedWith(receiveMutate)
      const dialog = openDialog()
      fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })

      expect(dialog.queryByTestId('over-delivery-item-1')).not.toBeInTheDocument()
      fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))
      expect(receiveMutate.mock.calls[0][0].items[0]).not.toHaveProperty('overDelivery')
    })

    it('says "Menge eingeben" under the disabled confirm button and shows no reason once a quantity is entered', () => {
      const dialog = openDialog()
      expect(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt })).toBeDisabled()
      expect(dialog.getByTestId('disabled-reason')).toHaveTextContent(detail.receiveDialog.quantityRequired)
      fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })
      expect(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt })).toBeEnabled()
      expect(dialog.queryByTestId('disabled-reason')).not.toBeInTheDocument()
    })

    it('shows "Rest übernehmen" once as column header, not as text in every row', () => {
      const dialog = openDialog()
      expect(dialog.getAllByText(detail.receiveDialog.takeRest, { selector: ':not(.sr-only)' })).toHaveLength(1)
    })

    it('blocks the receipt while the warehouses are still loading', () => {
      asMock(locationsApi.useLocations).mockReturnValue({ data: undefined, isLoading: true })
      const dialog = openDialog()
      fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })
      expect(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt })).toBeDisabled()
    })

    it('hides the warehouse choice and sends none when the site has one warehouse', () => {
      succeedWith(receiveMutate)
      const dialog = openDialog()
      expect(dialog.queryByLabelText(detail.receiveDialog.warehouse)).not.toBeInTheDocument()
      fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })
      fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))
      expect(receiveMutate.mock.calls[0][0]).not.toHaveProperty('warehouseRootId')
    })

    describe('two warehouses at the site', () => {
      beforeEach(() => {
        window.localStorage.clear()
        setLocations([
          warehouse('wh-tire', 'WH-TIRE-01', 'Reifenhotel'),
          warehouse('wh-parts', 'WH-VIE-01', 'Teilelager'),
          { id: 'bin-1', code: 'WH-VIE-01-A01', name: 'Bin', type: 'bin' },
        ])
      })

      it('ignores a remembered tire hotel and still preselects the general warehouse', () => {
        window.localStorage.setItem('receive-warehouse:last', 'wh-tire')
        const dialog = openDialog()
        expect(dialog.getByRole('combobox')).toHaveTextContent(/WH-VIE-01/)
      })

      it('preselects the general warehouse, not the tire hotel, and sends it', () => {
        succeedWith(receiveMutate)
        const dialog = openDialog()
        expect(dialog.getByRole('combobox')).toHaveTextContent(/WH-VIE-01/)
        fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })
        fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))
        expect(receiveMutate.mock.calls[0][0]).toMatchObject({ warehouseRootId: 'wh-parts' })
      })

      it('blocks the receipt with a reason while several general warehouses stay unchosen', () => {
        setLocations([
          warehouse('wh-a', 'WH-VIE-01', 'Teilelager'),
          warehouse('wh-b', 'WH-VIE-02', 'Zentrallager'),
        ])
        const dialog = openDialog()
        expect(dialog.getByText(detail.receiveDialog.warehousePlaceholder)).toBeInTheDocument()
        fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })
        const confirm = dialog.getByRole('button', { name: deFinance.actions.confirmReceipt })
        expect(confirm).toBeDisabled()
        expect(dialog.getByText(detail.receiveDialog.warehouseRequired)).toBeInTheDocument()
        fireEvent.click(confirm)
        expect(receiveMutate).not.toHaveBeenCalled()
      })

      it('AUT-2644: says "→ Lager wählen" until a warehouse is chosen, then names it', async () => {
        setLocations([
          warehouse('wh-a', 'WH-VIE-01', 'Teilelager'),
          warehouse('wh-b', 'WH-VIE-02', 'Zentrallager'),
        ])
        const dialog = openDialog()
        expect(dialog.getByTestId('receive-target')).toHaveTextContent('→ Lager wählen')
        fireEvent.click(dialog.getByRole('combobox'))
        fireEvent.click(await screen.findByRole('option', { name: /WH-VIE-02/ }))
        expect(dialog.getByTestId('receive-target')).toHaveTextContent('→ Zentrallager')
      })

      it('marks the target warehouse as required and says "Ziellager wählen" under the confirm button', () => {
        setLocations([
          warehouse('wh-a', 'WH-VIE-01', 'Teilelager'),
          warehouse('wh-b', 'WH-VIE-02', 'Zentrallager'),
        ])
        const dialog = openDialog()
        const label = dialog.getByText(detail.receiveDialog.warehouse)
        expect(label.className).toContain("after:content-['*']")
        expect(dialog.getByRole('combobox')).toHaveAttribute('aria-required', 'true')
        fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })
        const confirm = dialog.getByRole('button', { name: deFinance.actions.confirmReceipt })
        const reason = dialog.getByTestId('disabled-reason')
        expect(reason).toHaveTextContent(detail.receiveDialog.warehouseRequired)
        expect(confirm).toHaveAttribute('aria-describedby', reason.id)
        expect(confirm).not.toHaveAttribute('title')
      })

      it('marks the tire hotel as special warehouse and keeps it selectable', async () => {
        succeedWith(receiveMutate)
        const dialog = openDialog()
        fireEvent.click(dialog.getByRole('combobox'))
        fireEvent.click(await screen.findByRole('option', { name: /WH-TIRE-01.*Spezial-Lager/ }))
        expect(dialog.getByRole('combobox')).toHaveTextContent(/WH-TIRE-01/)
      })

      it('sends the chosen warehouse with the receipt', async () => {
        succeedWith(receiveMutate)
        const dialog = openDialog()
        fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })
        fireEvent.click(dialog.getByRole('combobox'))
        fireEvent.click(await screen.findByRole('option', { name: /WH-VIE-01/ }))
        fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))
        expect(receiveMutate).toHaveBeenCalledWith(
          {
            orderId: 'po-1',
            items: [{ itemId: 'item-1', quantity: 1 }],
            receivedOn: todayInputValue(),
            warehouseRootId: 'wh-parts',
            idempotencyKey: expect.any(String),
          },
          expect.any(Object),
        )
      })
    })

    it('reports a failed receipt and keeps the dialog open', () => {
      failWith(receiveMutate)
      const dialog = openDialog()
      fireEvent.change(dialog.getByRole('textbox', { name: /Empfangsmenge/ }), { target: { value: '1' } })
      fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.confirmReceipt }))

      expect(toast.error).toHaveBeenCalledWith(detail.toast.receiveFailed)
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    it('closes on cancel', () => {
      const dialog = openDialog()
      fireEvent.click(dialog.getByRole('button', { name: deFinance.actions.cancel }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('keeps the receipt label and marks the button pending while receiving', () => {
      asMock(purchaseOrderApi.useReceiveGoods).mockReturnValue({ mutate: receiveMutate, isPending: true })
      const dialog = openDialog()
      const confirm = dialog.getByRole('button', { name: deFinance.actions.confirmReceipt })
      expect(confirm).toBeDisabled()
      expect(confirm).toHaveAttribute('aria-busy', 'true')
    })
  })

  describe('cancel order (AUT-2575)', () => {
    const sentOrder = { ...draftPurchaseOrder, status: 'SENT' as const, sent_at: '2026-12-14T10:00:00.000Z' }
    const cancelCopy = detail.cancel
    const openCancelDialog = async (name: string) => {
      await choose('status', name)
      return screen.getByTestId('po-cancel-dialog')
    }

    it('WHEN a sent order is cancelled THEN the reason is required, the disabled button says why, and the reason is sent', async () => {
      setPo(sentOrder)
      renderPage()

      const dialog = await openCancelDialog(deFinance.actions.cancelOrder)
      const submit = within(dialog).getByRole('button', { name: new RegExp(`^${cancelCopy.submit}$`) })
      expect(submit).toBeDisabled()
      expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(cancelCopy.reasonRequired)
      expect(submit).toHaveAttribute('aria-describedby', within(dialog).getByTestId('disabled-reason').id)
      expect(within(dialog).getByLabelText(new RegExp(cancelCopy.reasonLabel))).toHaveAttribute('aria-required', 'true')

      fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '  Lieferant liefert nicht mehr ' } })
      expect(within(dialog).queryByTestId('disabled-reason')).not.toBeInTheDocument()
      fireEvent.click(submit)

      await vi.waitFor(() =>
        expect(cancelOrderAsync).toHaveBeenCalledWith({ id: 'po-1', reason: 'Lieferant liefert nicht mehr' }),
      )
    })

    it('WHEN the order is partly delivered THEN the action is "Rest stornieren" and the delivered quantity stays', async () => {
      setPo({
        ...sentOrder,
        status: 'PARTIAL',
        items: [{ ...sentOrder.items[0], quantity: 5, quantity_received: 2 }],
      })
      renderPage()

      const dialog = await openCancelDialog(deFinance.actions.cancelRest)
      expect(within(dialog).getByRole('button', { name: cancelCopy.submitRest })).toBeInTheDocument()
      expect(within(dialog).getByRole('heading')).toHaveTextContent('Rest von PO-2026-0001 stornieren')
    })

    it('WHEN the order is a DRAFT or the role is read-only THEN there is no cancel action', () => {
      setPo(draftPurchaseOrder)
      const { unmount } = renderPage()
      expect(entriesOf('status')).toEqual([deFinance.actions.markAsSent])
      unmount()

      setPo(sentOrder)
      roleMock.role = 'DEMO'
      renderPage()
      expect(menuButton('status')).toBeNull()
    })

    it('WHEN the order is CANCELLED THEN it is read-only with the reason, and offers no cancel, receive or edit', () => {
      setPo({
        ...sentOrder,
        status: 'CANCELLED',
        cancelled_at: '2026-12-15T09:00:00.000Z',
        cancel_reason: 'Fehlbestellung',
      })
      renderPage()

      expect(screen.getByTestId('po-read-only-note')).toHaveTextContent(detail.readOnlyCancelled)
      expect(screen.getByTestId('po-cancelled-note')).toHaveTextContent('Fehlbestellung')
      for (const menu of ['status', 'more'] as const) expect(menuButton(menu)).toBeNull()
      expect(mainButton()).toBeNull()
      expect(screen.queryByRole('button', { name: detail.editOrder })).not.toBeInTheDocument()
    })
  })

  describe('supplier not informed (AUT-3294)', () => {
    const sentOrder = { ...draftPurchaseOrder, status: 'SENT' as const, sent_at: '2026-08-19T00:00:00.000Z' }
    const actions = deFinance.actions
    const outdated = deFinance.purchaseOrders.detail.supplierOutdated

    beforeEach(() => {
      asMock(purchaseOrderApi.useSupplierInformedByPhone).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    })

    it('WHEN a sent order was changed THEN the header says so and offers to send the change', () => {
      setPo({ ...sentOrder, supplier_change_pending: true })
      renderPage()

      expect(screen.getByTestId('po-supplier-outdated')).toHaveTextContent(outdated.changed)
      fireEvent.click(screen.getByRole('button', { name: actions.sendChange }))
      const dialog = within(screen.getByRole('dialog'))
      expect(dialog.getByRole('button', { name: deFinance.purchaseOrders.detail.send.byPhone })).toBeInTheDocument()
    })

    it('WHEN nothing changed THEN there is no hint and the order can be sent again', () => {
      setPo(sentOrder)
      renderPage()

      expect(screen.queryByTestId('po-supplier-outdated')).not.toBeInTheDocument()
      expect(entriesOf('more')).toContain(actions.resend)
    })

    it('WHEN a sent order was cancelled THEN the header offers to send the cancellation', () => {
      setPo({ ...sentOrder, status: 'CANCELLED', supplier_change_pending: true })
      renderPage()

      expect(screen.getByTestId('po-supplier-outdated')).toHaveTextContent(outdated.cancelled)
      expect(screen.getByRole('button', { name: actions.sendCancellation })).toBeInTheDocument()
    })

    it('WHEN the role may not send THEN no send button shows', () => {
      roleMock.role = 'DEMO'
      setPo({ ...sentOrder, supplier_change_pending: true })
      renderPage()

      expect(screen.queryByRole('button', { name: actions.sendChange })).not.toBeInTheDocument()
    })
  })

  describe('palette ?action= handoff (Scenario 4)', () => {
    const renderAt = (entry: string) =>
      render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={[entry]}>
            <PurchaseOrderDetail />
            <EntityActionConfirmHost />
          </MemoryRouter>
        </QueryClientProvider>,
      )

    it('opens the receive goods dialog when ?action=purchaseOrder.receive is present', () => {
      renderAt('/purchase-orders/po-1?action=purchaseOrder.receive')
      expect(
        screen.getByRole('heading', {
          name: detail.receiveDialog.title.replace('{{orderNumber}}', draftPurchaseOrder.order_number),
        }),
      ).toBeInTheDocument()
    })

    it('opens the cancel dialog when ?action=purchaseOrder.cancel is present (Cmd+K parity)', () => {
      setPo({ ...draftPurchaseOrder, status: 'SENT' })
      renderAt('/purchase-orders/po-1?action=purchaseOrder.cancel')
      expect(screen.getByTestId('po-cancel-dialog')).toBeInTheDocument()
    })

    it('focuses the quick-add part search input when ?action=purchaseOrder.quickAdd is present', () => {
      renderAt('/purchase-orders/po-1?action=purchaseOrder.quickAdd')
      expect(searchInput()).toHaveFocus()
    })

    it('keeps ?action=purchaseOrder.quickAdd until the order has loaded, then focuses the search', () => {
      function Harness() {
        const [loaded, setLoaded] = useState(false)
        asMock(purchaseOrderApi.usePurchaseOrder).mockReturnValue(
          loaded
            ? { data: draftPurchaseOrder, isLoading: false, error: null }
            : { data: undefined, isLoading: true, error: null },
        )
        return (
          <>
            <button type="button" aria-label="load-order" onClick={() => setLoaded(true)} />
            <PurchaseOrderDetail />
          </>
        )
      }

      render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={['/purchase-orders/po-1?action=purchaseOrder.quickAdd']}>
            <Harness />
          </MemoryRouter>
        </QueryClientProvider>,
      )
      expect(screen.queryByPlaceholderText(detail.searchPartsPlaceholder)).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'load-order' }))
      expect(searchInput()).toHaveFocus()
    })
  })
})

describe('PurchaseOrderReceipts', () => {
  const po = {
    ...draftPurchaseOrder,
    status: 'PARTIAL',
    items: [{ ...draftPurchaseOrder.items[0], id: 'item-1', quantity: 10, quantity_received: 6 }],
  }
  const renderReceipts = (query: unknown) => {
    asMock(purchaseOrderApi.usePurchaseOrderReceipts).mockReturnValue(query)
    return render(
      <MemoryRouter>
        <CardPlaceContext value="side"><PurchaseOrderReceipts po={po as never} /></CardPlaceContext>
      </MemoryRouter>,
    )
  }

  afterEach(() => cleanup())

  it('lists the receipts with date, delivery note, quantities, note and user in the order given', () => {
    renderReceipts({
      isLoading: false,
      isError: false,
      data: [
        {
          id: 'r1',
          delivery_note_number: 'LS-4711',
          received_on: '2026-12-01',
          note: 'Karton beschädigt',
          received_by: { id: 'u1', name: 'Anna Teile' },
          createdAt: '2026-12-01T09:00:00.000Z',
          lines: [{ purchase_order_item_id: 'item-1', quantity: 4 }],
        },
        {
          id: 'r2',
          delivery_note_number: null,
          received_on: '2026-12-03',
          note: null,
          received_by: { id: 'u2', name: null },
          createdAt: '2026-12-03T09:00:00.000Z',
          lines: [{ purchase_order_item_id: 'item-1', quantity: 2 }],
        },
      ],
    })

    const rows = within(screen.getByTestId('purchase-order-receipts')).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText(formatDate('2026-12-01'))).toBeInTheDocument()
    expect(within(rows[0]).getByText('LS-4711')).toBeInTheDocument()
    expect(within(rows[0]).getByText('4 × BRK-001')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Karton beschädigt')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Anna Teile')).toBeInTheDocument()
    expect(within(rows[1]).getByText(detail.receipts.noDeliveryNote)).toBeInTheDocument()
    // AUT-2558: a user without a name shows a neutral text, never an address.
    expect(within(rows[1]).getByText(detail.history.unknownActor)).toBeInTheDocument()
    expect(rows[1].textContent).not.toContain('@')
  })

  it('shows no card in the side panel without receipts', () => {
    renderReceipts({ isLoading: false, isError: false, data: [] })
    expect(screen.queryByText(detail.receipts.title)).not.toBeInTheDocument()
    cleanup()
    renderReceipts({ isLoading: false, isError: true, data: undefined })
    expect(screen.getByText(detail.receipts.title)).toBeInTheDocument()
  })

  it('shows an error message when the receipts cannot be loaded', () => {
    renderReceipts({ isLoading: false, isError: true, data: undefined })
    expect(screen.getByRole('alert')).toHaveTextContent(detail.receipts.loadError)
  })
})
