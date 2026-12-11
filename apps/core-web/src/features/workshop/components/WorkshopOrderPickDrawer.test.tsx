import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkshopOrderPickDrawer } from './WorkshopOrderPickDrawer'
import { toast } from 'sonner'
import { deWorkshop } from '@/test/de-workshop'
import { changeUiLanguage } from '@/lib/i18n'
import * as locationsApi from '@/api/locations'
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

const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>
const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

function createTask(lineQty: number, pickedQty?: number, unit?: string) {
  return {
    id: 'task-1',
    title: 'Inspect',
    lineItems: [
      { id: 'line-1', type: 'PART', catalogItemId: 'catalog-1', itemNo: 'PART-001', description: 'Air filter', qty: lineQty, ...(unit ? { unit } : {}), ...(pickedQty === undefined ? {} : { pickedQty }) },
    ],
  }
}

function createOrder(tote: string, lineQty = 2, status = 'IN_PROGRESS', pickedQty?: number, unit?: string) {
  return {
    id: 'order-1',
    order_number: 'WO-2026-0001',
    status,
    customer: { id: 'customer-1', type: 'PRIVATE', first_name: 'Ada', last_name: 'Lovelace' },
    tasks: [createTask(lineQty, pickedQty, unit)],
    staging_location_id: tote,
    stagingLocationId: tote,
  }
}

describe('WorkshopOrderPickDrawer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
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
    mocked(stagingTotesApi.useWorkshopStagingTotes).mockReturnValue({ data: undefined } as never)
    mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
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
    expect(quantityInput).toHaveValue(2)
    expect(screen.getByTestId('pick-tote-assigned')).toHaveTextContent('TOTE-01 - Primary Tote')
    expect(screen.queryByRole('combobox')).toBeNull()

    fireEvent.change(quantityInput, { target: { value: '1' } })
    expect(quantityInput).toHaveValue(1)

    order = createOrder('tote-2', 5)

    rerender(
      <QueryClientProvider client={queryClient}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(screen.getByLabelText(qtyLabel)).toHaveValue(1)
    expect(screen.getByTestId('pick-tote-assigned')).toBeInTheDocument()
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
    expect(quantityInput).toHaveValue(1)
    expect(screen.getByRole('columnheader', { name: deWorkshop.pick.drawer.colPicked })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: deWorkshop.pick.drawer.colOpen })).toBeInTheDocument()

    fireEvent.change(quantityInput, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.pickAll }))
    expect(screen.getByLabelText(qtyLabel)).toHaveValue(1)
  })

  // AUT-2057: litre articles take "4,5"; the unit is shown next to the quantities.
  it('prefills 4,5 for a litre article and submits the decimal quantity with its unit shown', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync, isPending: false })
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: createOrder('tote-1', 4.5, 'IN_PROGRESS', undefined, 'l'),
      isLoading: false,
    })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    const quantityInput = screen.getByLabelText(qtyLabel)
    expect(quantityInput).toHaveValue('4,5')
    expect(screen.getAllByText(/4,5 l/).length).toBeGreaterThan(0)

    fireEvent.change(quantityInput, { target: { value: '4,5' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
    })
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ items: [{ workshopTaskLineItemId: 'line-1', quantity: 4.5 }] }),
      }),
    )
  })

  it('refuses a fraction for a piece article and shows the whole-number text', async () => {
    await changeUiLanguage('de')
    const mutateAsync = vi.fn()
    mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync, isPending: false })
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: createOrder('tote-1', 2, 'IN_PROGRESS', undefined, 'pcs'),
      isLoading: false,
    })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )

    fireEvent.change(screen.getByLabelText(qtyLabel), { target: { value: '0.5' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: deWorkshop.pick.drawer.confirm }))
    })
    expect(screen.getByText(deWorkshop.pick.drawer.qtyInvalid.replace('{{itemNo}}', 'PART-001'))).toBeInTheDocument()
    expect(mutateAsync).not.toHaveBeenCalled()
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
    ['de', 'INVOICED', 'Fakturiert'],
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
      data: createOrder('tote-1', 2, 'SCHEDULED'),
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
      render(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter>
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
      expect(screen.getByRole('link', { name: deWorkshop.pick.drawer.createTote })).toHaveAttribute('href', '/settings/locations')
    })

    it('shows no link without location permission', () => {
      accessState.withoutLocationManage = true
      renderEmpty()
      expect(screen.getByText(deWorkshop.pick.drawer.noToteNoAccess)).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: deWorkshop.pick.drawer.createTote })).not.toBeInTheDocument()
    })
  })
})

