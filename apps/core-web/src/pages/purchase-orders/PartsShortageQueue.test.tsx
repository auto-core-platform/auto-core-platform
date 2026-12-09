import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { toast } from 'sonner'
import * as requisitionApi from '@/api/parts-requisitions'
import * as vendorApi from '@/api/vendors'
import type { PartsShortage } from '@/api/types'
import PartsShortageQueue from './PartsShortageQueue'

registerGermanUiForTests()

const navigateMock = vi.hoisted(() => vi.fn())
vi.mock('@/api/parts-requisitions', async () => {
  const actual = await vi.importActual<typeof import('@/api/parts-requisitions')>('@/api/parts-requisitions')
  return { ...actual, usePartsShortages: vi.fn(), useOrderShortages: vi.fn() }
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
    mutate = vi.fn()
    asMock(requisitionApi.useOrderShortages).mockReturnValue({ mutate, isPending: false })
    asMock(vendorApi.useVendors).mockReturnValue({
      data: { data: [{ id: 'v-1', name: 'Teile Nord', supportedBrands: [{ id: 7, name: 'VW' }] }, { id: 'v-2', name: 'Audi only', supportedBrands: [{ id: 9, name: 'Audi' }] }] },
    })
  })
  afterEach(cleanup)

  it('lists each shortage with order link, plate and appointment', () => {
    setShortages({ data: [brakePads] })
    renderPage()
    expect(screen.getByRole('link', { name: 'WO-2026-0003' })).toHaveAttribute('href', '/workshop/orders/wo-3')
    expect(screen.getByText(/W-7741UA/)).toBeInTheDocument()
    expect(screen.getByText(/Termin 09\.12\./)).toBeInTheDocument()
  })

  it('keeps ordering disabled until a vendor is chosen, then orders and opens the purchase order', async () => {
    setShortages({ data: [brakePads] })
    mutate.mockImplementation((_vars, options) => options.onSuccess({ id: 'po-9', order_number: 'PO-2026-0009' }))
    renderPage()
    const order = screen.getByRole('button', { name: text.order })
    expect(order).toBeDisabled()

    fireEvent.click(screen.getByRole('combobox'))
    expect(screen.queryByRole('option', { name: 'Audi only' })).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    expect(order).toBeEnabled()
    fireEvent.click(order)

    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        vehicleMakeBrandId: 7,
        vendorId: 'v-1',
        lines: [{ shortage: brakePads, unitCost: 42.5 }],
      }),
      expect.any(Object),
    )
    expect(toast.success).toHaveBeenCalled()
    expect(navigateMock).toHaveBeenCalledWith('/purchase-orders/po-9')
  })

  it('blocks ordering while a unit cost is invalid', async () => {
    setShortages({ data: [brakePads] })
    renderPage()
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    fireEvent.change(screen.getByLabelText(deFinance.columns.unitCost), { target: { value: 'abc' } })
    expect(screen.getByRole('button', { name: text.order })).toBeDisabled()
  })

  it('shows the error toast and keeps the page when ordering fails', async () => {
    setShortages({ data: [brakePads] })
    mutate.mockImplementation((_vars, options) => options.onError(new Error('boom')))
    renderPage()
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile Nord' }))
    fireEvent.click(screen.getByRole('button', { name: text.order }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('cannot select a line without a catalog item and says why', () => {
    setShortages({ data: [freeText] })
    renderPage()
    expect(screen.getByRole('checkbox')).toBeDisabled()
    expect(screen.getByText(text.noCatalogItem)).toBeInTheDocument()
  })

  it('shows the empty state', () => {
    setShortages({ data: [] })
    renderPage()
    expect(screen.getByText(text.empty)).toBeInTheDocument()
  })

  it('shows the load error', () => {
    setShortages({ error: new Error('x') })
    renderPage()
    expect(screen.getByText(text.loadFailed)).toBeInTheDocument()
  })
})
