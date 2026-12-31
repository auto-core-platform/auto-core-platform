import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import * as authSessionApi from '@/api/auth-session'
import * as inventoryApi from '@/api/inventory'
import * as locationsApi from '@/api/locations'
import * as workshopApi from '@/api/workshop'
import * as notFoundApi from '@/api/workshop-pick-not-found'
import * as stagingTotesApi from '@/api/workshop-staging-totes'
import { getSelectionPaletteSections } from '@/features/actions/selection-palette-store'
import { changeUiLanguage } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import { WorkshopOrderPickDrawer } from './WorkshopOrderPickDrawer'

vi.mock('@/api/auth-session')
vi.mock('@/api/inventory')
vi.mock('@/api/locations')
vi.mock('@/api/workshop')
vi.mock('@/api/workshop-pick-not-found')
vi.mock('@/api/workshop-staging-totes')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const role = vi.hoisted(() => ({ current: 'SALES' as 'SALES' | 'ADMIN' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current) }))

const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>
const text = deWorkshop.pick.notFound
const report = vi.fn()
const adjust = vi.fn()

const order = {
  id: 'order-1',
  order_number: 'WO-2026-0001',
  status: 'IN_PROGRESS',
  customer: { id: 'customer-1', type: 'PRIVATE', first_name: 'Ada', last_name: 'Lovelace' },
  tasks: [
    {
      id: 'task-1',
      title: 'Inspect',
      lineItems: [
        { id: 'line-1', type: 'PART', catalogItemId: 'catalog-1', itemNo: 'PART-001', description: 'Air filter', qty: 2 },
      ],
    },
  ],
  staging_location_id: 'tote-1',
  stagingLocationId: 'tote-1',
}

const bin = { id: 'bin-5', code: '05', name: 'Fach 05', parentName: null }
const otherBin = { id: 'bin-7', code: '07', name: 'Fach 07', parentName: null }
const line = {
  workshopTaskLineItemId: 'line-1',
  remaining: '2',
  shortage: '0',
  reserved: '0',
  available: '7',
  ordered: '0',
  releasable: '0',
  purchaseOrder: null,
  location: bin,
  bins: [
    { ...bin, planned: '2', available: '3' },
    { ...otherBin, planned: '0', available: '4' },
  ],
}

function renderDrawer() {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <WorkshopOrderPickDrawer orderId='order-1' open onOpenChange={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

const openDialog = () => fireEvent.click(screen.getByRole('button', { name: text.action }))
const quantityInput = () => screen.getByLabelText(text.question)
const send = () => act(async () => void fireEvent.click(screen.getByRole('button', { name: text.report })))

describe('Nicht gefunden in the pick drawer (AUT-4108)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    role.current = 'SALES'
    report.mockResolvedValue({
      catalogItemId: 'catalog-1',
      locationId: 'bin-5',
      expectedQuantity: '3',
      countNumber: 'INV-2026-0007',
      otherBins: [{ ...otherBin, available: '4' }],
    })
    mocked(authSessionApi.useAuthSession).mockReturnValue({ data: { activeRole: 'SALES' } })
    mocked(locationsApi.useLocations).mockReturnValue({
      data: [{ id: 'tote-1', code: 'TOTE-01', name: 'Tote', type: 'staging_tote' }],
      isLoading: false,
    })
    mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isLoading: false })
    mocked(workshopApi.useWorkshopPickAvailability).mockReturnValue({ data: { lines: [line] } })
    mocked(workshopApi.usePickWorkshopParts).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    mocked(workshopApi.useReleaseOrderedPickLine).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    mocked(stagingTotesApi.useWorkshopStagingTotes).mockReturnValue({ data: undefined })
    mocked(notFoundApi.useReportPickNotFound).mockReturnValue({ mutateAsync: report, isPending: false })
    mocked(inventoryApi.useAdjustInventoryStock).mockReturnValue({
      mutate: adjust,
      isPending: false,
      isSuccess: false,
      error: null,
    })
  })

  afterEach(async () => {
    cleanup()
    await changeUiLanguage('de')
  })

  it('WHEN the bin is empty THEN two taps report 0 and the line takes nothing', async () => {
    renderDrawer()
    openDialog()
    expect(screen.getByRole('dialog', { name: 'PART-001 nicht in Fach 05' })).toBeInTheDocument()
    expect(quantityInput()).toHaveValue('0')

    await send()

    expect(report).toHaveBeenCalledWith({ lineId: 'line-1', locationId: 'bin-5', countedQuantity: 0 })
    expect(screen.getByText(text.reported.replace('{{count}}', 'INV-2026-0007'))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: text.order })).toHaveAttribute('href', '/purchase-orders/shortages?order=order-1')
    // Without stock.adjust there is no correction.
    expect(screen.queryByRole('button', { name: /korrigieren/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: text.done }))
    expect(screen.getByRole('textbox', { name: /Air filter/ })).toHaveValue('0')
  })

  it('WHEN a permitted user corrects the stock THEN the movement names the order and the bin', async () => {
    role.current = 'ADMIN'
    renderDrawer()
    openDialog()
    fireEvent.change(quantityInput(), { target: { value: '1' } })
    await send()

    fireEvent.click(screen.getByRole('button', { name: text.correct.replace('{{qty}}', '1') }))

    expect(mocked(inventoryApi.useAdjustInventoryStock)).toHaveBeenCalledWith('catalog-1')
    expect(adjust).toHaveBeenCalledWith({
      locationId: 'bin-5',
      countedQuantity: 1,
      expectedQuantity: 3,
      reason: 'SHRINKAGE',
      note: 'Nicht gefunden · Auftrag WO-2026-0001 · Fach 05',
    }, expect.any(Object))
  })

  it('WHEN another bin holds the part THEN one tap takes it from there', async () => {
    renderDrawer()
    openDialog()
    await send()

    fireEvent.click(screen.getByRole('button', { name: 'Fach 07 nehmen (4)' }))

    expect(screen.queryByRole('dialog', { name: /nicht in/ })).toBeNull()
    expect(screen.getByRole('textbox', { name: /Air filter/ })).toHaveValue('2')
    expect(screen.getByTestId('pick-line-location')).toHaveTextContent('Fach 07: 2')
  })

  it.each(['', '-1', 'x'])('WHEN the quantity is "%s" THEN reporting is disabled with the reason', async (value) => {
    renderDrawer()
    openDialog()
    fireEvent.change(quantityInput(), { target: { value } })

    expect(screen.getByRole('button', { name: text.report })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.invalid)
  })

  it('WHEN the report fails THEN the error is shown and the question stays', async () => {
    report.mockRejectedValue(new Error('Server down'))
    renderDrawer()
    openDialog()

    await send()

    expect(toast.error).toHaveBeenCalledWith(text.failed)
    expect(quantityInput()).toBeInTheDocument()
  })

  it('WHEN a line has no bin THEN it offers no report', () => {
    mocked(workshopApi.useWorkshopPickAvailability).mockReturnValue({
      data: { lines: [{ ...line, location: null, bins: [] }] },
    })
    renderDrawer()

    expect(screen.queryByRole('button', { name: text.action })).toBeNull()
  })

  it('WHEN the drawer is open THEN Cmd+K offers the report per line', () => {
    renderDrawer()

    const items = getSelectionPaletteSections().flatMap((section) => section.items)
    expect(JSON.stringify(items.map((item) => item.label))).toContain(text.action)
  })

  it('WHEN the language is English THEN the dialog is English', async () => {
    await act(() => changeUiLanguage('en'))
    renderDrawer()
    fireEvent.click(screen.getByRole('button', { name: 'Not found' }))

    expect(screen.getByRole('dialog', { name: 'PART-001 not in Fach 05' })).toBeInTheDocument()
    expect(screen.getByLabelText('How many are there?')).toBeInTheDocument()
  })
})
