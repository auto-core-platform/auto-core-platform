import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render as renderBare, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkshopOrderPickDrawer } from './WorkshopOrderPickDrawer'
import { toast } from 'sonner'
import { deWorkshop } from '@/test/de-workshop'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { stripLazyNamespacesForTest } from '@/test/lazy-namespace-test-helpers'
import { useUnsavedLeaveGuard } from '@/hooks/useUnsavedLeaveGuard'
import { guardedNavigation } from '@/lib/navigation-guard'
import * as locationsApi from '@/api/locations'
import { useOptionalAuth } from '@/auth/AuthProvider'
import * as workshopApi from '@/api/workshop'
import * as stagingTotesApi from '@/api/workshop-staging-totes'
import * as authSessionApi from '@/api/auth-session'
import { accessForRole } from '@/access/test-access'
import { toAccess } from '@/access/access'
import { MemoryRouter } from 'react-router-dom'

const qtyLabel = deWorkshop.pick.drawer.qtyAria
  .replace('{{description}}', 'Air filter')
  .replace('{{itemNo}}', 'PART-001')

vi.mock('@/api/locations')
vi.mock('@/api/workshop')
vi.mock('@/api/workshop-staging-totes')
vi.mock('@/api/auth-session')
vi.mock('@/auth/AuthProvider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/auth/AuthProvider')>()),
  useOptionalAuth: vi.fn(),
}))
const accessState = vi.hoisted(() => ({ withoutLocationManage: false }))
vi.mock('@/access/use-access', () => ({
  useAccess: () => {
    const access = accessForRole('SALES')
    return accessState.withoutLocationManage
      ? toAccess({
          permissions: [...access.permissions].filter((p) => p !== 'stock.location.manage'),
          uiProfile: 'STANDARD',
          permissionsVersion: 'test-no-location-manage',
        })
      : access
  },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const navigateMock = vi.hoisted(() => vi.fn())
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return {
    ...actual,
    useNavigate: () => navigateMock,
    // Every render below has a router (the order number in the head is a link), so a second one steps aside.
    MemoryRouter: (props: Parameters<typeof actual.MemoryRouter>[0]) =>
      actual.useInRouterContext() ? props.children : <actual.MemoryRouter {...props} />,
  }
})

const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter })
const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>
const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

function createTask(lineQty: number, pickedQty?: number, consumedQty?: number) {
  return {
    id: 'task-1',
    title: 'Inspect',
    lineItems: [
      { id: 'line-1', type: 'PART', catalogItemId: 'catalog-1', itemNo: 'PART-001', description: 'Air filter', qty: lineQty, ...(pickedQty === undefined ? {} : { pickedQty }), ...(consumedQty === undefined ? {} : { consumedQty }) },
    ],
  }
}

function createOrder(tote: string, lineQty = 2, status = 'IN_PROGRESS', pickedQty?: number, consumedQty?: number) {
  return {
    id: 'order-1',
    order_number: 'WO-2026-0001',
    status,
    customer: { id: 'customer-1', type: 'PRIVATE', first_name: 'Ada', last_name: 'Lovelace' },
    tasks: [createTask(lineQty, pickedQty, consumedQty)],
    staging_location_id: tote,
    stagingLocationId: tote,
  }
}

describe('WorkshopOrderPickDrawer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    window.localStorage.clear()
    accessState.withoutLocationManage = false

    mocked(authSessionApi.useAuthSession).mockReturnValue({ data: { activeRole: 'SALES' } })
    mocked(locationsApi.useLocations).mockReturnValue({
      data: [
        { id: 'tote-1', code: 'TOTE-01', name: 'Primary Tote', type: 'staging_tote' },
        { id: 'tote-2', code: 'TOTE-02', name: 'Overflow Tote', type: 'staging_tote' },
      ],
      isLoading: false,
    })
    mocked(workshopApi.useWorkshopPickAvailability).mockReturnValue({ data: { lines: [] } } as never)
    mocked(workshopApi.lookupPickScanCode).mockResolvedValue({ part: null })
    mocked(stagingTotesApi.useWorkshopStagingTotes).mockReturnValue({ data: undefined } as never)
    mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    mocked(workshopApi.useReleaseOrderedPickLine).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ lineId: 'line-1', released: '4' }),
      isPending: false,
      variables: undefined,
    } as never)
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    cleanup()
  })

  it('keeps edited quantities when the order data refreshes while the drawer stays open', () => {
    let order = createOrder('tote-1')

    mocked(workshopApi.useWorkshopOrder).mockImplementation(() => ({
      data: order,
      isLoading: false,
    }))

    const queryClient = createQueryClient()
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <WorkshopOrderPickDrawer orderId='order-1' open={false} onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    rerender(
      <QueryClientProvider client={queryClient}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    vi.runAllTimers()

    expect(screen.queryByText(/Teile einem Bereitstellungsbehälter/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Einen Bereitstellungsbehälter für diesen Transfer wählen/)).not.toBeInTheDocument()

    const quantityInput = screen.getByLabelText(qtyLabel)
    expect(quantityInput).toHaveValue('2')
    expect(screen.getByTestId('pick-tote-assigned')).toHaveTextContent('TOTE-01 - Primary Tote')
    expect(screen.queryByRole('combobox')).toBeNull()

    fireEvent.change(quantityInput, { target: { value: '1' } })
    expect(quantityInput).toHaveValue('1')

    order = createOrder('tote-2', 5)

    rerender(
      <QueryClientProvider client={queryClient}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(screen.getByLabelText(qtyLabel)).toHaveValue('1')
    expect(screen.getByTestId('pick-tote-assigned')).toBeInTheDocument()
  })

  it('names free-text parts as "Ohne Artikelnummer" next to the pickable ones (AUT-4089)', () => {
    const order = createOrder('tote-1')
    order.tasks[0].lineItems.push({ id: 'free-1', type: 'PART', catalogItemId: null, itemNo: '', description: 'Keilriemen', qty: 1 } as never)
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isLoading: false })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const notice = screen.getByTestId('pick-free-parts')
    expect(notice).toHaveTextContent(deWorkshop.pick.drawer.noArticle)
    expect(notice).toHaveTextContent('Keilriemen × 1 · Inspect')
    expect(screen.getByLabelText(qtyLabel)).toHaveValue('2')
  })

  it('shows no "Ohne Artikelnummer" notice when every part has an article (AUT-4089)', () => {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder('tote-1'), isLoading: false })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(screen.queryByTestId('pick-free-parts')).toBeNull()
  })

  // AUT-2052: scan mode builds on the visible quantities; manual edits survive later scans.
  it('keeps manual quantity edits between scans, counts by EAN and reports complete lines', () => {
    const order = createOrder('tote-1', 3)
    order.tasks[0].lineItems.push({
      id: 'line-2', type: 'PART', catalogItemId: 'catalog-2', itemNo: 'PART-002', description: 'Oil', qty: 2, ean: '4006381333931',
    } as never)
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isLoading: false })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const scanInput = screen.getByTestId('pick-scan-input')
    const scan = (code: string) => {
      fireEvent.change(scanInput, { target: { value: code } })
      fireEvent.keyDown(scanInput, { key: 'Enter' })
    }
    const airFilter = () => screen.getByLabelText(qtyLabel)
    const oil = () => screen.getByLabelText(deWorkshop.pick.drawer.qtyAria.replace('{{description}}', 'Oil').replace('{{itemNo}}', 'PART-002'))

    scan('PART-001')
    scan('PART-001')
    expect(airFilter()).toHaveValue('2')
    expect(oil()).toHaveValue('0')

    fireEvent.change(airFilter(), { target: { value: '1' } })
    scan('4006381333931')
    expect(airFilter()).toHaveValue('1')
    expect(oil()).toHaveValue('1')

    fireEvent.change(oil(), { target: { value: '2' } })
    scan('4006381333931')
    expect(oil()).toHaveValue('2')
    expect(screen.getByRole('alert')).toHaveTextContent('bereits komplett')
  })

  // AUT-4080: litres in one scan, typed quantity after a scan, German decimals.
  it('sets litres with one scan, keeps a comma quantity and takes a number typed after a scan', async () => {
    const order = createOrder('tote-1', 20)
    order.tasks[0].lineItems.push({
      id: 'line-2', type: 'PART', catalogItemId: 'catalog-2', itemNo: 'OIL-1', description: 'Oil', qty: 4.5, unit: 'l',
    } as never)
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isLoading: false })
    mocked(workshopApi.useWorkshopPickAvailability).mockReturnValue({
      data: {
        lines: [{ workshopTaskLineItemId: 'line-2', remaining: '4.5', shortage: '0', reserved: '4.5', available: '10.25', ordered: '0', releasable: '0', purchaseOrder: null, location: null }],
      },
    } as never)
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const scan = (code: string) => {
      const input = screen.getByTestId('pick-scan-input')
      fireEvent.change(input, { target: { value: code } })
      fireEvent.keyDown(input, { key: 'Enter' })
    }
    const airFilter = () => screen.getByLabelText(qtyLabel)
    const oil = () => screen.getByLabelText(deWorkshop.pick.drawer.qtyAria.replace('{{description}}', 'Oil').replace('{{itemNo}}', 'OIL-1'))
    expect(screen.getByTestId('pick-line-stock')).toHaveTextContent('Reserviert: 4,5 · Verfügbar: 10,25')

    scan('OIL-1')
    expect(oil()).toHaveValue('4,5')
    expect(screen.getByTestId('pick-scan-feedback')).toHaveTextContent('OIL-1: 4,5 von 4,5')

    fireEvent.change(oil(), { target: { value: '3,5' } })
    scan('OIL-1')
    expect(oil()).toHaveValue('3,5')

    scan('PART-001')
    scan('20')
    expect(airFilter()).toHaveValue('20')
    expect(oil()).toHaveValue('3,5')
    expect(screen.getByTestId('pick-scan-feedback')).toHaveTextContent('PART-001: 20 von 20')

    scan('2,5')
    expect(screen.getByRole('alert')).toHaveTextContent('ganze Zahl')
    expect(airFilter()).toHaveValue('20')

    // After a wrong article a number applies to nothing.
    await act(async () => scan('WRONG-1'))
    await act(async () => scan('7'))
    expect(airFilter()).toHaveValue('20')
    expect(screen.getByRole('alert')).toHaveTextContent('Code unbekannt')
  })

  // The delayed jump to the scan field after a tote choice must not pull the cursor out of a quantity field.
  it('leaves the cursor in a quantity field that was entered right after choosing the tote', () => {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder(null as never), isLoading: false })
    Element.prototype.scrollIntoView = vi.fn()
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    act(() => vi.runAllTimers())
    const chooseTote = (name: RegExp) => {
      fireEvent.click(screen.getByRole('combobox'))
      fireEvent.click(screen.getByRole('option', { name }))
    }

    chooseTote(/TOTE-01/)
    act(() => vi.advanceTimersByTime(30))
    expect(screen.getByTestId('pick-scan-input')).toHaveFocus()
    screen.getByLabelText(qtyLabel).focus()
    act(() => vi.runAllTimers())
    expect(screen.getByLabelText(qtyLabel)).toHaveFocus()

    chooseTote(/TOTE-02/)
    act(() => vi.runAllTimers())
    expect(screen.getByTestId('pick-scan-input')).toHaveFocus()
  })

  // AUT-4782: the locations can answer later than the drawer opens.
  const renderWithDelayedLocations = (tote: string | null) => {
    const locations = mocked(locationsApi.useLocations)
    const answer = locationsApi.useLocations()
    locations.mockReturnValue({ data: undefined, isLoading: true })
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder(tote as never), isLoading: false })
    const queryClient = createQueryClient()
    const drawer = () => (
      <QueryClientProvider client={queryClient}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>
    )
    const { rerender } = render(drawer())
    act(() => vi.advanceTimersByTime(1000))
    return (response: unknown = answer) => {
      locations.mockReturnValue(response)
      rerender(drawer())
      act(() => vi.advanceTimersByTime(30))
    }
  }

  it('focuses the tote picker as soon as the delayed locations arrive, once per opening (AUT-4782)', () => {
    const answerLocations = renderWithDelayedLocations(null)
    expect(screen.queryByRole('combobox')).toBeNull()

    answerLocations()
    expect(screen.getByRole('combobox')).toHaveFocus()

    screen.getByTestId('pick-scan-input').focus()
    answerLocations({ data: undefined, isLoading: true })
    answerLocations()
    expect(screen.getByTestId('pick-scan-input')).toHaveFocus()
  })

  it('focuses the scan field without waiting for the locations when a tote is set (AUT-4782)', () => {
    const answerLocations = renderWithDelayedLocations('tote-1')
    expect(screen.getByTestId('pick-scan-input')).toHaveFocus()

    answerLocations()
    expect(screen.getByTestId('pick-scan-input')).toHaveFocus()
  })

  it('leaves the cursor in a quantity field when the delayed locations arrive (AUT-4782)', () => {
    const answerLocations = renderWithDelayedLocations(null)
    screen.getByLabelText(qtyLabel).focus()

    answerLocations()
    expect(screen.getByRole('combobox')).toBeInTheDocument()
    expect(screen.getByLabelText(qtyLabel)).toHaveFocus()
  })

  // AUT-2041: partially picked line prefills and "pick all" use the open quantity.
  it('prefills the open quantity and shows picked and open per line after a partial pick', () => {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: createOrder('tote-1', 2, 'IN_PROGRESS', 1),
      isLoading: false,
    })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    const quantityInput = screen.getByLabelText(qtyLabel)
    expect(quantityInput).toHaveValue('1')
    expect(screen.getByRole('columnheader', { name: deWorkshop.pick.drawer.colPicked })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: deWorkshop.pick.drawer.colOpen })).toBeInTheDocument()

    fireEvent.change(quantityInput, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.pickAll }))
    expect(screen.getByLabelText(qtyLabel)).toHaveValue('1')
  })

  it.each([
    [0, 1],
    [1, 0],
  ])('separates "Entnommen" %i from "Bereitgelegt" %i (AUT-4112)', (consumedQty, staged) => {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: createOrder('tote-1', 2, 'IN_PROGRESS', 1, consumedQty),
      isLoading: false,
    })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    const row = screen.getByLabelText(qtyLabel).closest('tr') as HTMLElement
    expect(row).toHaveTextContent(`${deWorkshop.pick.drawer.colPicked}: ${staged} `)
    const consumed = within(row).queryByTestId('pick-line-consumed')
    if (consumedQty > 0) {
      expect(consumed).toHaveTextContent(`${deWorkshop.pick.drawer.consumed}: 1`)
    } else {
      expect(consumed).toBeNull()
    }
  })

  describe('ordered lines (AUT-2762)', () => {
    const orderedEntry = (overrides: Record<string, unknown> = {}) => ({
      workshopTaskLineItemId: 'line-1',
      remaining: '4',
      shortage: '0',
      reserved: '0',
      available: '20',
      ordered: '4',
      releasable: '4',
      purchaseOrder: { id: 'po-1', number: 'PO-2026-0007' },
      location: null,
      ...overrides,
    })

    function renderOrdered(entry: ReturnType<typeof orderedEntry>) {
      mocked(workshopApi.useWorkshopOrder).mockReturnValue({
        data: createOrder('tote-1', 4),
        isLoading: false,
      })
      mocked(workshopApi.useWorkshopPickAvailability).mockReturnValue({ data: { lines: [entry] } } as never)
      render(
        <MemoryRouter>
          <QueryClientProvider client={createQueryClient()}>
            <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
          </QueryClientProvider>
        </MemoryRouter>,
      )
    }

    it('shows the purchase order with a link and prefills nothing', () => {
      renderOrdered(orderedEntry())

      const ordered = screen.getByTestId('pick-line-ordered')
      expect(ordered).toHaveTextContent(deWorkshop.pick.drawer.ordered.replace('{{qty}}', '4'))
      expect(within(ordered).getByRole('link', { name: 'PO-2026-0007' })).toHaveAttribute(
        'href',
        '/purchase-orders/po-1',
      )
      expect(screen.getByLabelText(qtyLabel)).toHaveValue('')
    })

    it('shows Offen and the total without the ordered quantity', () => {
      renderOrdered(orderedEntry())

      const row = screen.getByLabelText(qtyLabel).closest('tr') as HTMLElement
      expect(row).toHaveTextContent(`${deWorkshop.pick.drawer.colOpen}: 0`)
      expect(screen.getByText(deWorkshop.pick.drawer.totalQty.replace('{{qty}}', '0'))).toBeInTheDocument()
    })

    it('reports nothing released when the line is already received', async () => {
      mocked(workshopApi.useReleaseOrderedPickLine).mockReturnValue({
        mutateAsync: vi.fn().mockResolvedValue({ lineId: 'line-1', released: '0' }),
        isPending: false,
        variables: undefined,
      } as never)
      renderOrdered(orderedEntry())

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.takeFromStock }))
      })

      expect(toast.error).toHaveBeenCalledWith(deWorkshop.pick.drawer.takeFromStockNothing)
      expect(toast.success).not.toHaveBeenCalled()
    })

    it('offers no release for a partly received line', () => {
      renderOrdered(orderedEntry({ releasable: '0' }))

      expect(screen.getByTestId('pick-line-ordered')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: deWorkshop.pick.drawer.takeFromStock })).toBeNull()
    })

    it('releases the order binding with "Aus Lager nehmen" while free stock exists', async () => {
      const mutateAsync = vi.fn().mockResolvedValue({ lineId: 'line-1', released: '4' })
      mocked(workshopApi.useReleaseOrderedPickLine).mockReturnValue({
        mutateAsync,
        isPending: false,
        variables: undefined,
      } as never)
      renderOrdered(orderedEntry())

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.takeFromStock }))
      })

      expect(mutateAsync).toHaveBeenCalledWith({ orderId: 'order-1', lineId: 'line-1' })
      expect(toast.success).toHaveBeenCalledWith(deWorkshop.pick.drawer.takeFromStockDone)
    })

    it('reports a failed release and keeps the drawer usable', async () => {
      mocked(workshopApi.useReleaseOrderedPickLine).mockReturnValue({
        mutateAsync: vi.fn().mockRejectedValue(new Error('boom')),
        isPending: false,
        variables: undefined,
      } as never)
      renderOrdered(orderedEntry())

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.takeFromStock }))
      })

      expect(toast.error).toHaveBeenCalledWith(deWorkshop.pick.drawer.takeFromStockFailed)
      expect(toast.success).not.toHaveBeenCalled()
    })

    it('offers no release without free stock', () => {
      renderOrdered(orderedEntry({ available: '0' }))

      expect(screen.getByTestId('pick-line-ordered')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: deWorkshop.pick.drawer.takeFromStock })).toBeNull()
    })

    it('shows a requisition without purchase order as "Bedarf gemeldet", not "Bestellt" (AUT-4112)', () => {
      renderOrdered(orderedEntry({ ordered: '1', requested: '1', purchaseOrder: null }))

      expect(screen.getByTestId('pick-line-requested')).toHaveTextContent(
        deWorkshop.pick.drawer.requested.replace('{{qty}}', '1'),
      )
      expect(screen.queryByTestId('pick-line-ordered')).toBeNull()
    })

    it('shows the outstanding quantity with the delivery day (AUT-4112)', () => {
      renderOrdered(
        orderedEntry({
          ordered: '1',
          purchaseOrder: { id: 'po-1', number: 'PO-2026-0007', expectedDeliveryDate: '2026-12-22' },
        }),
      )

      expect(screen.getByTestId('pick-line-ordered')).toHaveTextContent(
        `${deWorkshop.pick.drawer.ordered.replace('{{qty}}', '1')} · PO-2026-0007 · ${deWorkshop.pick.drawer.expected.replace('{{date}}', '22.12.')}`,
      )
      expect(screen.queryByTestId('pick-line-requested')).toBeNull()
    })

    it('prefills the open quantity again once nothing is ordered', () => {
      renderOrdered(orderedEntry({ ordered: '0', purchaseOrder: null }))

      expect(screen.queryByTestId('pick-line-ordered')).toBeNull()
      expect(screen.getByLabelText(qtyLabel)).toHaveValue('4')
    })
  })

  it.each([
    ['URGENT', 1],
    [null, 0],
  ])('shows the Dringend badge in the drawer for priority %s (AUT-4087)', (priority, expected) => {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: { ...createOrder('tote-1'), priority }, isLoading: false })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(screen.queryAllByText(deWorkshop.orderPriorityBadge.URGENT)).toHaveLength(expected)
  })

  it('shows fully picked lines greyed with a check, without an input, and blocks confirm', () => {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: createOrder('tote-1', 2, 'IN_PROGRESS', 2),
      isLoading: false,
    })
    const { container } = render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(screen.queryByLabelText(qtyLabel)).not.toBeInTheDocument()
    expect(container.ownerDocument.querySelector('[data-line-done="true"]')).not.toBeNull()
    expect(screen.getByRole('img', { name: deWorkshop.pick.drawer.linePicked })).toBeInTheDocument()
    expect(screen.queryByText(deWorkshop.pick.drawer.linePicked)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deWorkshop.pick.drawer.pickAll })).toBeDisabled()
    expect(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm })).toBeDisabled()
  })

  // AUT-3875: picking before approval is allowed with a hint, after a decline it is not.
  it.each([
    ['WAITING', deWorkshop.pick.drawer.waitingApproval, false],
    ['DECLINED', deWorkshop.pick.drawer.declined, true],
  ])('shows the KVA hint for %s and blocks confirm only when declined', (approval, hint, blocked) => {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: { ...createOrder('tote-1'), pick_approval: approval },
      isLoading: false,
    })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(screen.getByTestId('pick-approval-notice')).toHaveTextContent(hint)
    expect(screen.queryByText(deWorkshop.pick.drawer.notEligible)).not.toBeInTheDocument()
    const confirm = screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm })
    if (blocked) expect(confirm).toBeDisabled()
    else expect(confirm).toBeEnabled()
  })

  it('uses the localized pick failure when a mutation throws raw diagnostic text', async () => {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: createOrder('tote-1'),
      isLoading: false,
    })
    mocked(workshopApi.usePickWorkshopParts).mockReturnValue({
      mutateAsync: vi.fn().mockRejectedValue(new Error('Internal stock write failure')),
      isPending: false,
    })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId="order-1" open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
    })

    expect(toast.error).toHaveBeenCalledWith(deWorkshop.pick.drawer.failed)
  })

  describe('source bins (AUT-4086)', () => {
    const bin = (id: string, name: string, planned: string, available: string) => ({
      id,
      code: id,
      name,
      parentName: null,
      planned,
      available,
    })

    function renderWithBins(bins: ReturnType<typeof bin>[]) {
      const mutateAsync = vi.fn().mockResolvedValue({})
      mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder('tote-1'), isLoading: false })
      mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync, isPending: false })
      mocked(workshopApi.useWorkshopPickAvailability).mockReturnValue({
        data: {
          lines: [
            {
              workshopTaskLineItemId: 'line-1',
              remaining: '2',
              shortage: '0',
              reserved: '0',
              available: '4',
              ordered: '0',
              releasable: '0',
              purchaseOrder: null,
              location: null,
              bins,
            },
          ],
        },
      } as never)
      render(
        <MemoryRouter>
          <QueryClientProvider client={createQueryClient()}>
            <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
          </QueryClientProvider>
        </MemoryRouter>,
      )
      return mutateAsync
    }

    const shownBins = () => screen.getAllByTestId('pick-line-bin').map((entry) => entry.textContent)
    const confirmPick = () =>
      act(async () => {
        fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
      })
    const twoBins = [bin('b03', 'Fach 03', '1', '1'), bin('b12', 'Fach 12', '1', '1'), bin('b20', 'Fach 20', '0', '2')]

    it('names every needed bin with its quantity and follows the typed quantity', () => {
      renderWithBins(twoBins)

      expect(shownBins()).toEqual(['Fach 03: 1', 'Fach 12: 1'])
      fireEvent.change(screen.getByLabelText(qtyLabel), { target: { value: '1' } })
      expect(shownBins()).toEqual(['Fach 03: 1'])
    })

    it('books the chosen bin', async () => {
      const mutateAsync = renderWithBins(twoBins)

      fireEvent.keyDown(screen.getByTestId('pick-line-location'), { key: 'Enter' })
      const option = deWorkshop.pick.drawer.binOption.replace('{{bin}}', 'Fach 20').replace('{{qty}}', '2')
      fireEvent.click(screen.getByRole('menuitemradio', { name: option }))
      expect(shownBins()).toEqual(['Fach 20: 2'])
      await confirmPick()

      expect(mutateAsync.mock.calls[0][0].payload.items).toEqual([
        { workshopTaskLineItemId: 'line-1', quantity: 2, sourceLocationId: 'b20' },
      ])
    })

    it('sends no bin without a choice', async () => {
      const mutateAsync = renderWithBins(twoBins)

      await confirmPick()

      expect(mutateAsync.mock.calls[0][0].payload.items).toEqual([{ workshopTaskLineItemId: 'line-1', quantity: 2 }])
    })

    // AUT-4083: a pick that waits for the network keeps the bin it was confirmed with.
    it('locks the bin while waiting and books the chosen one on reconnect', async () => {
      let online = false
      const onLine = vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online)
      const mutateAsync = renderWithBins(twoBins)
      fireEvent.keyDown(screen.getByTestId('pick-line-location'), { key: 'Enter' })
      const option = deWorkshop.pick.drawer.binOption.replace('{{bin}}', 'Fach 20').replace('{{qty}}', '2')
      fireEvent.click(screen.getByRole('menuitemradio', { name: option }))

      await confirmPick()
      expect(screen.getByTestId('pick-line-location')).toBeDisabled()

      await act(async () => {
        online = true
        window.dispatchEvent(new Event('online'))
      })

      expect(mutateAsync.mock.calls[0][0].payload.items).toEqual([
        { workshopTaskLineItemId: 'line-1', quantity: 2, sourceLocationId: 'b20' },
      ])
      onLine.mockRestore()
    })

    it('shows a single bin without a choice', () => {
      renderWithBins([bin('b03', 'Fach 03', '2', '5')])

      expect(screen.getByTestId('pick-line-location')).toHaveTextContent('Fach 03: 2')
      expect(screen.queryByRole('button', { name: /Fach 03/ })).not.toBeInTheDocument()
    })
  })

  // AUT-2058: the success toast offers the tote slip with order, mechanic and tote.
  it('offers a print action for the tote slip after a successful pick', async () => {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder('tote-1'), isLoading: false })
    mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} mechanicName='Max Mechaniker' />
      </QueryClientProvider>,
    )

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
    })

    const options = mocked(toast.success).mock.calls[0][1] as { action: { label: string; onClick: () => void } }
    expect(options.action.label).toBe(deWorkshop.pick.drawer.printSlip)
    options.action.onClick()
    expect(navigateMock).toHaveBeenCalledWith(
      '/workshop/pick-list/order-1/tote-slip?mechanic=Max+Mechaniker&tote=TOTE-01+-+Primary+Tote',
    )
  })

  // AUT-4100: the slip names who staged the parts.
  it('passes the signed-in user to the tote slip as the one who staged', async () => {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder('tote-1'), isLoading: false })
    mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false })
    mocked(useOptionalAuth).mockReturnValue({ user: { displayName: 'Lisa Lager' } } as never)
    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
    })

    const options = mocked(toast.success).mock.calls[0][1] as { action: { onClick: () => void } }
    options.action.onClick()
    expect(navigateMock).toHaveBeenCalledWith(expect.stringContaining('stagedBy=Lisa+Lager'))
    mocked(useOptionalAuth).mockReset()
  })

  // AUT-2306: more than open is stopped in the row before the request, with the part number and both quantities.
  it('marks the row and sends nothing when more than the open quantity is entered', async () => {
    await changeUiLanguage('de')
    const mutateAsync = vi.fn()
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder('tote-1', 2), isLoading: false })
    mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync, isPending: false })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    const input = screen.getByLabelText(qtyLabel)
    fireEvent.change(input, { target: { value: '5' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
    })

    expect(mutateAsync).not.toHaveBeenCalled()
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('PART-001: 5 eingegeben, max. 2 offen.')
    fireEvent.click(screen.getByRole('button', { name: 'Auf 2 setzen' }))
    expect(input).toHaveValue('2')
  })

  // AUT-4081: quantity fields read numbers the way the page shows them.
  describe('thousands dot and decimal comma', () => {
    function renderLine(unit: string, open: number) {
      const mutateAsync = vi.fn().mockResolvedValue({})
      const order = createOrder('tote-1', open)
      Object.assign(order.tasks[0].lineItems[0], { unit })
      mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isLoading: false })
      mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync, isPending: false })
      render(
        <QueryClientProvider client={createQueryClient()}>
          <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
        </QueryClientProvider>,
      )
      // By part number, so the same lookup works in both UI languages.
      return { mutateAsync, input: screen.getByRole('textbox', { name: /PART-001/ }) }
    }
    const confirm = () =>
      act(async () => {
        fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
      })
    const booked = (quantity: number) =>
      expect.objectContaining({ payload: expect.objectContaining({ items: [{ workshopTaskLineItemId: 'line-1', quantity }] }) })

    it('books "1.200" screws as 1200 and shows the read value before booking', async () => {
      await changeUiLanguage('de')
      const { mutateAsync, input } = renderLine('pcs', 1500)
      expect(screen.queryByTestId('pick-quantity-readback')).toBeNull()
      fireEvent.change(input, { target: { value: '1.200' } })
      expect(screen.getByTestId('pick-quantity-readback')).toHaveTextContent('= 1.200')
      await confirm()
      expect(mutateAsync).toHaveBeenCalledWith(booked(1200))
    })

    it('reads "1.200" litres as 1200, refuses it above the open quantity and offers no silent 1,2', async () => {
      await changeUiLanguage('de')
      const { mutateAsync, input } = renderLine('l', 3)
      fireEvent.change(input, { target: { value: '1.200' } })
      expect(screen.getByTestId('pick-quantity-readback')).toHaveTextContent('= 1.200')
      await confirm()
      expect(mutateAsync).not.toHaveBeenCalled()
      expect(screen.getByRole('alert')).toHaveTextContent('PART-001: 1.200 eingegeben, max. 3 offen.')
    })

    it.each(['4,5', '4.5'])('books "%s" litres as 4.5', async (typed) => {
      await changeUiLanguage('de')
      const { mutateAsync, input } = renderLine('l', 10)
      fireEvent.change(input, { target: { value: typed } })
      await confirm()
      expect(mutateAsync).toHaveBeenCalledWith(booked(4.5))
    })

    it.each(['de', 'en'] as const)('shows open quantity, error and button in one number format (%s)', async (language) => {
      await changeUiLanguage(language)
      try {
        const { mutateAsync, input } = renderLine('pcs', 1500)
        expect(input).toHaveValue('1500')
        expect(screen.getByRole('table')).toHaveTextContent('1.500')
        expect(screen.getByRole('table')).not.toHaveTextContent('1,500')
        fireEvent.change(input, { target: { value: '2.000' } })
        expect(screen.getByTestId('pick-quantity-readback')).toHaveTextContent('= 2.000')
        await act(async () => {
          fireEvent.submit(input.closest('form') as HTMLFormElement)
        })
        expect(mutateAsync).not.toHaveBeenCalled()
        expect(screen.getByRole('alert')).toHaveTextContent(/2\.000.*max\. 1\.500/)
        fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: /1\.500/ }))
        expect(input).toHaveValue('1500')
        fireEvent.change(input, { target: { value: '1.200' } })
        await act(async () => {
          fireEvent.submit(input.closest('form') as HTMLFormElement)
        })
        expect(mutateAsync).toHaveBeenCalledWith(booked(1200))
      } finally {
        await changeUiLanguage('de')
      }
    })
  })

  // AUT-2045: one tote per open order; the free tote is preselected and an occupied one is marked.
  describe('staging tote occupancy', () => {
    const totes = {
      totes: [
        { id: 'tote-1', code: 'TOTE-01', name: 'Primary Tote', occupiedByOrderNumber: 'WO-2026-0004' },
        { id: 'tote-2', code: 'TOTE-02', name: 'Overflow Tote', occupiedByOrderNumber: null },
      ],
      suggestedLocationId: 'tote-2',
    }

    function renderDrawer() {
      render(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter>
            <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
          </MemoryRouter>
        </QueryClientProvider>,
      )
    }

    it('preselects the free tote and marks the occupied one with its order number', async () => {
      await changeUiLanguage('de')
      mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder(null as never), isLoading: false })
      mocked(stagingTotesApi.useWorkshopStagingTotes).mockReturnValue({ data: totes } as never)
      renderDrawer()

      const trigger = screen.getByRole('combobox')
      expect(trigger).toHaveTextContent('TOTE-02 - Overflow Tote')
      expect(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm })).not.toBeDisabled()

      fireEvent.click(trigger)
      expect(screen.getByTestId('pick-tote-occupied')).toHaveTextContent('belegt: WO-2026-0004')
    })

    it('shows the occupying order when the server refuses the tote', async () => {
      await changeUiLanguage('de')
      mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder('tote-1'), isLoading: false })
      mocked(stagingTotesApi.useWorkshopStagingTotes).mockReturnValue({ data: totes } as never)
      mocked(workshopApi.usePickWorkshopParts).mockReturnValue({
        mutateAsync: vi
          .fn()
          .mockRejectedValue(
            Object.assign(new Error('occupied'), {
              status: 409,
              data: { code: 'STAGING_TOTE_OCCUPIED', orderNumber: 'WO-2026-0004' },
            }),
          ),
        isPending: false,
      })
      renderDrawer()

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
      })

      expect(screen.getByText('Behälter von WO-2026-0004 belegt. Anderen wählen.')).toBeInTheDocument()
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('locks the order tote and shows no marker when nothing is occupied', () => {
      mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder('tote-1'), isLoading: false })
      mocked(stagingTotesApi.useWorkshopStagingTotes).mockReturnValue({
        data: { totes: totes.totes.map((t) => ({ ...t, occupiedByOrderNumber: null })), suggestedLocationId: 'tote-1' },
      } as never)
      renderDrawer()

      expect(screen.getByTestId('pick-tote-assigned')).toHaveTextContent('TOTE-01 - Primary Tote')
      expect(screen.queryByRole('combobox')).toBeNull()
      expect(screen.queryByTestId('pick-tote-occupied')).toBeNull()
    })
  })

  describe('scanned codes (AUT-4097)', () => {
    function renderScan(orderTote: string | null = null, lines: object[] = []) {
      const order = createOrder(orderTote as never)
      order.tasks[0].lineItems.push(...(lines as never[]))
      mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isLoading: false })
      mocked(stagingTotesApi.useWorkshopStagingTotes).mockReturnValue({
        data: {
          totes: [{ id: 'tote-2', code: 'TOTE-02', name: 'Overflow Tote', occupiedByOrderNumber: 'WO-2026-0004' }],
          suggestedLocationId: null,
        },
      } as never)
      render(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter>
            <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
          </MemoryRouter>
        </QueryClientProvider>,
      )
    }
    const scan = async (code: string) => {
      const input = screen.getByTestId('pick-scan-input')
      await act(async () => {
        fireEvent.change(input, { target: { value: code } })
        fireEvent.keyDown(input, { key: 'Enter' })
      })
    }
    const feedback = () => screen.getByTestId('pick-scan-feedback')

    it('selects the scanned tote and names the holder of an occupied one', async () => {
      await changeUiLanguage('de')
      renderScan()

      await scan('tote-02')
      expect(feedback()).toHaveTextContent('Kiste TOTE-02: belegt durch WO-2026-0004')
      expect(screen.getByRole('combobox')).not.toHaveTextContent('TOTE-02')

      await scan('TOTE-01')
      expect(feedback()).toHaveTextContent('Kiste TOTE-01 gewählt')
      expect(screen.getByRole('combobox')).toHaveTextContent('TOTE-01 - Primary Tote')
    })

    it('keeps the tote of the order when another label is scanned', async () => {
      await changeUiLanguage('de')
      renderScan('tote-1')

      await scan('TOTE-02')
      expect(feedback()).toHaveTextContent('Auftrag liegt in Kiste TOTE-01')
    })

    it('tells a foreign part from an unknown code and from a failed check', async () => {
      await changeUiLanguage('de')
      mocked(workshopApi.lookupPickScanCode)
        .mockResolvedValueOnce({ part: { name: 'Oil Filter', brand: 'Mahle' } })
        .mockResolvedValueOnce({ part: null })
        .mockRejectedValueOnce(new Error('offline'))
      renderScan('tote-1')

      await scan('OF-1007-MAH')
      expect(feedback()).toHaveTextContent('Oil Filter – Mahle gehört nicht zu diesem Auftrag')
      await scan('W-1234')
      expect(feedback()).toHaveTextContent('W-1234: Code unbekannt')
      await scan('W-9999')
      expect(feedback()).toHaveTextContent('W-9999: nicht geprüft, nichts gebucht')
      expect(screen.getByLabelText(qtyLabel)).toHaveValue('2')
    })

    it('drops the answer of an older scan', async () => {
      await changeUiLanguage('de')
      let answer: (value: { part: null }) => void = () => undefined
      mocked(workshopApi.lookupPickScanCode).mockReturnValue(new Promise((resolve) => (answer = resolve)))
      renderScan('tote-1')

      await scan('W-1234')
      await scan('PART-001')
      await act(async () => answer({ part: null }))
      expect(feedback()).toHaveTextContent('PART-001: 1 von 2')
    })

    it('asks which part for a shared OE number and counts the chosen one', async () => {
      await changeUiLanguage('de')
      const second = {
        id: 'line-2', type: 'PART', catalogItemId: 'catalog-2', itemNo: 'PART-002', description: 'Oil', qty: 2,
        oemCodes: ['06J115403Q'],
      }
      const third = { ...second, id: 'line-3', catalogItemId: 'catalog-3', itemNo: 'PART-003', description: 'Seal' }
      renderScan('tote-1', [second, third])

      await scan('06J115403Q')
      expect(feedback()).toHaveTextContent('06J115403Q: Welches Teil?')
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'PART-003 · Seal' }))
      })
      expect(feedback()).toHaveTextContent('PART-003: 1 von 2')
      expect(screen.queryByTestId('pick-scan-choices')).not.toBeInTheDocument()
      expect(screen.getByTestId('pick-scan-input')).toHaveFocus()
    })
  })

  // AUT-989: the drawer header printed the raw status code (INTAKE) instead of the shared WO status label.
  it.each([
    ['de', 'SCHEDULED', 'Geplant'],
    ['de', 'INTAKE', 'Annahme'],
    ['de', 'CONFIRMED', 'Bestätigt'],
    ['de', 'IN_PROGRESS', 'In Bearbeitung'],
    ['de', 'WAITING_PARTS', 'Wartet auf Teile'],
    ['de', 'WAITING_CUSTOMER', 'Wartet auf Kunde'],
    ['de', 'PAUSED', 'Pausiert'],
    ['de', 'COMPLETED', 'Abgeschlossen'],
    ['de', 'INVOICED', 'Verrechnet'],
    ['de', 'CANCELLED', 'Storniert'],
    ['de', 'UNEXPECTED_STATUS', 'Unbekannt'],
    ['en', 'INTAKE', 'Check-in'],
    ['en', 'IN_PROGRESS', 'In Progress'],
  ] as const)('shows the localized %s label for a %s order in the header', async (language, status, label) => {
    await changeUiLanguage(language)
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder('tote-1', 2, status), isLoading: false })

    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    const header = within(document.querySelector('[data-pick-drawer-header="true"]') as HTMLElement)
    expect(header.getByText(label, { exact: true })).toBeInTheDocument()
    expect(header.queryByText(status, { exact: true })).toBeNull()
    expect(header.queryByText(`status.${status}`, { exact: true })).toBeNull()
  })

  // AUT-1023: loading state must not flash the 'not released' warning or a settled '0 Positionen' badge.
  it('does not show the not-eligible warning or a 0-count badge while the order is loading', () => {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: undefined, isLoading: true })

    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(screen.queryByText(deWorkshop.pick.drawer.notEligible)).toBeNull()
    expect(screen.queryByText('0 Positionen')).toBeNull()
    expect(screen.queryByText(deWorkshop.pick.drawer.totalQty.replace('{{qty}}', '0'))).toBeNull()
  })

  // AUT-1023: eligible work orders show their pick lines without the not-eligible warning after load.
  it('shows pick lines without the not-eligible warning once an eligible order has loaded', () => {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: createOrder('tote-1', 2, 'INTAKE'),
      isLoading: false,
    })

    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(screen.queryByText(deWorkshop.pick.drawer.notEligible)).toBeNull()
    expect(screen.getByText('PART-001')).toBeInTheDocument()
  })

  // AUT-1023: genuinely non-eligible work orders still show the warning after loading finishes.
  it('shows the not-eligible warning once a non-eligible order has finished loading', () => {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: createOrder('tote-1', 2, 'COMPLETED'),
      isLoading: false,
    })

    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(screen.getByText(deWorkshop.pick.drawer.notEligible)).toBeInTheDocument()
  })

  // AUT-1023: singular/plural position count in DE and EN.
  it.each([
    ['de', 1, '1 Position'],
    ['de', 2, '2 Positionen'],
    ['en', 1, '1 line'],
    ['en', 2, '2 lines'],
  ] as const)('formats %s linesBadge for %i line(s) as %s', async (language, lineCount, expectedBadge) => {
    await changeUiLanguage(language)
    const order = createOrder('tote-1', 2, 'INTAKE')
    order.tasks = [
      {
        id: 'task-1',
        title: 'Inspect',
        lineItems: Array.from({ length: lineCount }, (_, index) => ({
          id: `line-${index + 1}`,
          type: 'PART' as const,
          catalogItemId: `catalog-${index + 1}`,
          itemNo: `PART-00${index + 1}`,
          description: `Part ${index + 1}`,
          qty: 2,
        })),
      },
    ]

    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isLoading: false })

    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    const header = within(document.querySelector('[data-pick-drawer-header="true"]') as HTMLElement)
    expect(header.getByText(expectedBadge, { exact: true })).toBeInTheDocument()
  })
  describe('empty tote list', () => {
    const renderEmpty = () => {
      mocked(locationsApi.useLocations).mockReturnValue({ data: [], isLoading: false })
      mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder('', 2), isLoading: false })
      renderBare(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter initialEntries={['/workshop/pick-list?q=1']}>
            <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
          </MemoryRouter>
        </QueryClientProvider>,
      )
      fireEvent.click(screen.getByRole('combobox'))
    }

    it('explains the next step and links to the location settings', () => {
      renderEmpty()
      expect(screen.getByText(deWorkshop.pick.drawer.noTote)).toBeInTheDocument()
      expect(screen.getByText(deWorkshop.pick.drawer.noToteHint)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: deWorkshop.pick.drawer.createTote })).toHaveAttribute(
        'href',
        `/settings/locations?type=staging_tote&returnTo=${encodeURIComponent('/workshop/pick-list?q=1')}`,
      )
    })

    it('shows no link without location permission', () => {
      accessState.withoutLocationManage = true
      renderEmpty()
      expect(screen.getByText(deWorkshop.pick.drawer.noToteNoAccess)).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: deWorkshop.pick.drawer.createTote })).not.toBeInTheDocument()
    })
  })

  // AUT-4083: without network the confirmed pick waits in the open drawer, visibly and cancellably.
  describe('without network', () => {
    let online = true
    let onLine: { mockRestore: () => void }
    const setOnline = (value: boolean) => {
      online = value
      window.dispatchEvent(new Event(value ? 'online' : 'offline'))
    }

    beforeEach(async () => {
      online = true
      onLine = vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online)
      await changeUiLanguage('de')
      mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder('tote-1'), isLoading: false })
    })

    afterEach(() => onLine.mockRestore())

    async function confirmOffline(mutateAsync = vi.fn().mockResolvedValue({}), onOpenChange = vi.fn()) {
      mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync, isPending: false })
      render(
        <QueryClientProvider client={createQueryClient()}>
          <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={onOpenChange} />
        </QueryClientProvider>,
      )
      await act(async () => {
        setOnline(false)
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
      })
      return { mutateAsync, onOpenChange }
    }

    const reconnect = () => act(async () => setOnline(true))

    it('says at once that it books later and locks the drawer', async () => {
      const { mutateAsync } = await confirmOffline()

      expect(screen.getByRole('status')).toHaveTextContent(deWorkshop.pick.drawer.waitingForNetwork)
      expect(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm })).toBeDisabled()
      expect(screen.getByLabelText(qtyLabel)).toBeDisabled()
      expect(screen.getAllByRole('button', { name: deWorkshop.pick.drawer.cancel })).toHaveLength(1)
      expect(mutateAsync).not.toHaveBeenCalled()
    })

    it('books once on reconnect and names order and tote', async () => {
      const { mutateAsync, onOpenChange } = await confirmOffline()

      await reconnect()
      await reconnect()

      expect(mutateAsync).toHaveBeenCalledTimes(1)
      expect(toast.success).toHaveBeenCalledWith('WO-2026-0001 in Kiste TOTE-01 nachgebucht.', expect.anything())
      expect(onOpenChange).toHaveBeenCalledWith(false)
    })

    it('locks the saved counts while waiting and clears them once booked', async () => {
      window.localStorage.clear()
      mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false })
      render(
        <QueryClientProvider client={createQueryClient()}>
          <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
        </QueryClientProvider>,
      )
      fireEvent.change(screen.getByLabelText(qtyLabel), { target: { value: '1' } })
      await act(async () => {
        setOnline(false)
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
      })

      expect(screen.getByRole('button', { name: deWorkshop.pick.drawer.discard })).toBeDisabled()
      expect(window.localStorage.getItem('acp:pick-draft:order-1')).not.toBeNull()

      await reconnect()

      expect(window.localStorage.getItem('acp:pick-draft:order-1')).toBeNull()
    })

    it('books nothing after Abbrechen and keeps the quantities', async () => {
      const { mutateAsync } = await confirmOffline()

      fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.cancel }))
      await reconnect()

      expect(mutateAsync).not.toHaveBeenCalled()
      expect(screen.queryByText(deWorkshop.pick.drawer.waitingForNetwork)).not.toBeInTheDocument()
      expect(screen.getByLabelText(qtyLabel)).toHaveValue('2')
    })

    it('asks before the drawer closes and drops the booking on Verwerfen', async () => {
      const { mutateAsync, onOpenChange } = await confirmOffline()

      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
      expect(onOpenChange).not.toHaveBeenCalled()
      fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: deWorkshop.pick.drawer.leaveDiscard }))
      await reconnect()

      expect(onOpenChange).toHaveBeenCalledWith(false)
      expect(mutateAsync).not.toHaveBeenCalled()
    })

    it('says that a sent but unanswered pick has to be checked and does not send it again', async () => {
      const mutateAsync = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
      mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync, isPending: false })
      render(
        <QueryClientProvider client={createQueryClient()}>
          <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
        </QueryClientProvider>,
      )

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
      })
      await reconnect()

      expect(toast.error).toHaveBeenCalledWith(deWorkshop.pick.drawer.noAnswer)
      expect(mutateAsync).toHaveBeenCalledTimes(1)
    })

    const askDrawer = () => screen.queryByRole('alertdialog')

    it('asks in German although no other lazy texts are loaded', async () => {
      stripLazyNamespacesForTest()
      await ensureNamespaceLoaded('workshop')
      await confirmOffline()

      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

      expect(askDrawer()).toHaveTextContent('Buchung verwerfen?')
      expect(askDrawer()).toHaveTextContent('Die Kommissionierung ist noch nicht gebucht.')
      expect(screen.getByRole('button', { name: 'Weiter warten' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Verwerfen' })).toBeInTheDocument()
    })

    // AUT-4095: on the order's own page the order number in the head closes the drawer.
    it('asks before the order number closes the drawer on the order page', async () => {
      window.history.pushState({}, '', '/workshop/orders/order-1')
      const onOpenChange = vi.fn()
      mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
      // Bare render: the file's wrapper router would start on "/".
      renderBare(
        <MemoryRouter initialEntries={['/workshop/orders/order-1']}>
          <QueryClientProvider client={createQueryClient()}>
            <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={onOpenChange} />
          </QueryClientProvider>
        </MemoryRouter>,
      )
      await act(async () => {
        setOnline(false)
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
      })

      fireEvent.click(screen.getByRole('link', { name: 'WO-2026-0001' }))

      expect(askDrawer()).toBeInTheDocument()
      expect(onOpenChange).not.toHaveBeenCalled()
      window.history.pushState({}, '', '/')
    })

    it('books only after Weiter warten when the network returns while it asks', async () => {
      const { mutateAsync } = await confirmOffline()

      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
      await reconnect()
      expect(mutateAsync).not.toHaveBeenCalled()

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.keepWaiting }))
      })
      expect(mutateAsync).toHaveBeenCalledTimes(1)
    })

    it('asks before in-app navigation and before a reload', async () => {
      await confirmOffline()
      const proceed = vi.fn()
      const unload = new Event('beforeunload', { cancelable: true })

      window.dispatchEvent(unload)
      act(() => guardedNavigation(proceed))

      expect(unload.defaultPrevented).toBe(true)
      expect(proceed).not.toHaveBeenCalled()
      fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: deWorkshop.pick.drawer.leaveDiscard }))
      expect(proceed).toHaveBeenCalledTimes(1)
    })
  })

  // AUT-4083: the order page mounts closed drawers next to its own leave guard (unsaved discounts, open scans).
  describe('next to the leave guard of the page', () => {
    const pageAsks = vi.fn()

    function PageGuard() {
      useUnsavedLeaveGuard(() => true, pageAsks)
      return null
    }

    function page(queryClient: QueryClient, drawer: 'none' | 'closed' | 'open') {
      return (
        <QueryClientProvider client={queryClient}>
          <PageGuard />
          {drawer === 'none' ? null : <WorkshopOrderPickDrawer orderId='order-1' open={drawer === 'open'} onOpenChange={vi.fn()} />}
        </QueryClientProvider>
      )
    }

    function pressBack() {
      const go = vi.spyOn(window.history, 'go').mockImplementation(() => {})
      // The guard first restores its own entry, then asks.
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
      go.mockRestore()
    }

    beforeEach(() => {
      mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder('tote-1'), isLoading: false })
    })

    it('leaves navigation and back to the page guard while a closed drawer mounts and unmounts', () => {
      const queryClient = createQueryClient()
      const { rerender } = render(page(queryClient, 'none'))

      for (const drawer of ['closed', 'none'] as const) {
        rerender(page(queryClient, drawer))
        pageAsks.mockClear()

        guardedNavigation(vi.fn())
        pressBack()

        expect(pageAsks).toHaveBeenCalledTimes(2)
      }
    })

    it('asks for the waiting pick first and then still for the page', async () => {
      const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      render(page(createQueryClient(), 'open'))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
      })
      const proceed = vi.fn()

      act(() => guardedNavigation(proceed))
      expect(pageAsks).not.toHaveBeenCalled()
      fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: deWorkshop.pick.drawer.leaveDiscard }))

      expect(pageAsks).toHaveBeenCalledTimes(1)
      expect(proceed).not.toHaveBeenCalled()
      onLine.mockRestore()
    })
  })
})

describe('WorkshopOrderPickDrawer saved draft (AUT-4082)', () => {
  const draftKey = 'acp:pick-draft:order-1'
  const mutateAsync = vi.fn()
  let order = createOrder('tote-1')

  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    order = createOrder('tote-1')
    mutateAsync.mockResolvedValue({})
    mocked(authSessionApi.useAuthSession).mockReturnValue({ data: { activeRole: 'SALES' } })
    mocked(locationsApi.useLocations).mockReturnValue({
      data: [{ id: 'tote-1', code: 'TOTE-01', name: 'Primary Tote', type: 'staging_tote' }],
      isLoading: false,
    })
    mocked(workshopApi.useWorkshopOrder).mockImplementation(() => ({ data: order, isLoading: false }))
    mocked(workshopApi.useWorkshopPickAvailability).mockReturnValue({ data: { lines: [] } } as never)
    mocked(stagingTotesApi.useWorkshopStagingTotes).mockReturnValue({ data: undefined } as never)
    mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync, isPending: false })
    mocked(workshopApi.useReleaseOrderedPickLine).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
      variables: undefined,
    } as never)
  })

  afterEach(cleanup)

  const openDrawer = () =>
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
  const quantity = () => screen.getByLabelText(qtyLabel)
  const scan = () => {
    const field = screen.getByTestId('pick-scan-input')
    fireEvent.change(field, { target: { value: 'PART-001' } })
    fireEvent.keyDown(field, { key: 'Enter' })
  }
  const discardButton = () => screen.queryByRole('button', { name: deWorkshop.pick.drawer.discard })

  it('marks an untouched quantity as prefilled and saves nothing', () => {
    openDrawer()

    expect(screen.getByText(deWorkshop.pick.drawer.prefilled)).toBeInTheDocument()
    expect(screen.queryByTestId('pick-line-counted')).not.toBeInTheDocument()
    expect(discardButton()).not.toBeInTheDocument()
    expect(window.localStorage.getItem(draftKey)).toBeNull()
  })

  it('shows the same scanned quantity with its check mark after closing and reopening', () => {
    const first = openDrawer()
    scan()
    first.unmount()

    openDrawer()

    expect(quantity()).toHaveValue('1')
    expect(screen.getByTestId('pick-line-counted')).toHaveTextContent(deWorkshop.pick.drawer.counted)
    expect(screen.queryByText(deWorkshop.pick.drawer.prefilled)).not.toBeInTheDocument()
    // The next scan builds on the saved count instead of starting over.
    scan()
    expect(quantity()).toHaveValue('2')
  })

  it('keeps a typed quantity and marks it as counted', () => {
    const first = openDrawer()
    fireEvent.change(quantity(), { target: { value: '1' } })
    first.unmount()

    openDrawer()

    expect(quantity()).toHaveValue('1')
    expect(screen.getByTestId('pick-line-counted')).toBeInTheDocument()
    expect(screen.queryByTestId('pick-draft-changed')).not.toBeInTheDocument()
  })

  it('warns when the order changed since the parts were counted', () => {
    const first = openDrawer()
    scan()
    first.unmount()
    order = createOrder('tote-1', 5)

    openDrawer()

    expect(screen.getByTestId('pick-draft-changed')).toHaveTextContent(deWorkshop.pick.drawer.draftChanged)
    expect(quantity()).toHaveValue('1')
  })

  it('deletes the saved counts on discard and shows the prefill again', () => {
    openDrawer()
    scan()

    fireEvent.click(discardButton()!)

    expect(window.localStorage.getItem(draftKey)).toBeNull()
    expect(quantity()).toHaveValue('2')
    expect(screen.queryByTestId('pick-scan-feedback')).not.toBeInTheDocument()
    expect(screen.getByText(deWorkshop.pick.drawer.prefilled)).toBeInTheDocument()
  })

  it('deletes the saved counts after booking', async () => {
    openDrawer()
    scan()
    expect(window.localStorage.getItem(draftKey)).not.toBeNull()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
    })

    expect(mutateAsync).toHaveBeenCalledWith({
      orderId: 'order-1',
      payload: { destinationLocationId: 'tote-1', items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }] },
    })
    expect(window.localStorage.getItem(draftKey)).toBeNull()
  })

  it('keeps the saved counts when booking fails', async () => {
    mutateAsync.mockRejectedValue(new Error('offline'))
    openDrawer()
    scan()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
    })

    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(window.localStorage.getItem(draftKey)).not.toBeNull()
  })

  it('keeps the focus on the scan field and drops a rejected scan message on discard', () => {
    openDrawer()
    scan()
    scan()
    scan()
    expect(screen.getByTestId('pick-scan-feedback')).toHaveTextContent('bereits komplett')

    fireEvent.click(discardButton()!)

    expect(screen.queryByTestId('pick-scan-feedback')).not.toBeInTheDocument()
    expect(screen.getByTestId('pick-scan-input')).toHaveFocus()
  })

  it.each(['{broken', '{"edits":null,"counted":[]}'])('opens with the prefill when the saved entry is %s', (entry) => {
    window.localStorage.setItem(draftKey, entry)

    openDrawer()

    expect(quantity()).toHaveValue('2')
    expect(discardButton()).not.toBeInTheDocument()
  })

  it.each([
    ['de', 'Bestand nicht abrufbar', 'Erneut laden'],
    ['en', 'Stock could not be loaded', 'Try again'],
  ])('WHEN the stock request fails (%s) THEN the drawer says so and reloads (AUT-4103)', async (language, message, retry) => {
    await changeUiLanguage(language as 'de' | 'en')
    const refetch = vi.fn()
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: createOrder('tote-1'), isLoading: false })
    mocked(workshopApi.useWorkshopPickAvailability).mockReturnValue({ data: undefined, isError: true, refetch } as never)
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(message)
    fireEvent.click(screen.getByRole('button', { name: retry }))
    expect(refetch).toHaveBeenCalledTimes(1)
    await changeUiLanguage('de')
  })
})

// AUT-4095: the head of the drawer says which car the parts are for.
describe('WorkshopOrderPickDrawer header', () => {
  const todayAtTen = () => {
    const date = new Date()
    date.setHours(10, 0, 0, 0)
    return date.toISOString()
  }
  const vehicle = { plate: 'W-11147T', make: 'Opel', model: 'Astra', year: 2019 }

  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    mocked(locationsApi.useLocations).mockReturnValue({
      data: [{ id: 'tote-1', code: 'TOTE-01', name: 'Primary Tote', type: 'staging_tote' }],
      isLoading: false,
    })
    mocked(workshopApi.useWorkshopPickAvailability).mockReturnValue({ data: { lines: [] } } as never)
    mocked(stagingTotesApi.useWorkshopStagingTotes).mockReturnValue({ data: undefined } as never)
    mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  })

  afterEach(cleanup)

  function openWith(order: Record<string, unknown>, { mechanicName, path = '/workshop/pick-list', onOpenChange = vi.fn() }: {
    mechanicName?: string
    path?: string
    onOpenChange?: (open: boolean) => void
  } = {}) {
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isLoading: false })
    renderBare(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={[path]}>
          <WorkshopOrderPickDrawer orderId='order-1' open mechanicName={mechanicName} onOpenChange={onOpenChange} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    return onOpenChange
  }

  const headerLine = () => screen.getByTestId('pick-drawer-vehicle-line')
  const orderLink = () => screen.getByRole('link', { name: 'WO-2026-0001' })

  it('names plate, vehicle, mechanic and appointment in one line', () => {
    openWith({ ...createOrder(''), vehicle, mechanic_name: 'Lukas Hofer', scheduled_start_at: todayAtTen() })

    expect(headerLine()).toHaveTextContent('W-11147T · 2019 Opel Astra · Lukas Hofer · Heute 10:00')
  })

  it('takes the mechanic of the queue row and leaves out what the order has not got', () => {
    openWith({ ...createOrder(''), vehicle }, { mechanicName: 'Lukas Hofer' })

    expect(headerLine().textContent).toBe('W-11147T · 2019 Opel Astra · Lukas Hofer')
  })

  it('shows no line when the order has none of the four facts', () => {
    openWith(createOrder(''))

    expect(screen.queryByTestId('pick-drawer-vehicle-line')).not.toBeInTheDocument()
  })

  it('leads from the order number to the order without closing the queue drawer first', () => {
    const onOpenChange = openWith(createOrder(''))

    expect(orderLink()).toHaveAttribute('href', '/workshop/orders/order-1')
    fireEvent.click(orderLink())
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('closes the drawer when the order number is used on the order itself', () => {
    const onOpenChange = openWith(createOrder(''), { path: '/workshop/orders/order-1' })

    fireEvent.click(orderLink())
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('names a chosen tote only once', () => {
    mocked(stagingTotesApi.useWorkshopStagingTotes).mockReturnValue({
      data: { totes: [], suggestedLocationId: 'tote-1' },
    } as never)
    openWith({ ...createOrder(''), staging_location_id: null, stagingLocationId: null })

    expect(screen.getByRole('combobox')).toHaveTextContent('TOTE-01 - Primary Tote')
    expect(screen.getAllByText(/TOTE-01/)).toHaveLength(1)
  })
})
