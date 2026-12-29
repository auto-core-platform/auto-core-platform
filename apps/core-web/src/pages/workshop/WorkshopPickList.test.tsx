import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as locationsApi from '@/api/locations'
import * as workshopApi from '@/api/workshop'
import * as partRequestsApi from '@/api/workshop-part-requests'
import * as partLinesApi from '@/api/workshop-part-lines'
import { getSelectionPaletteSections } from '@/features/actions/selection-palette-store'
import { changeUiLanguage } from '@/lib/i18n'
import { pickListRow } from '@/test/pick-list-row'
import WorkshopPickList from './WorkshopPickList'

vi.mock('@/api/locations')
vi.mock('@/api/workshop')
vi.mock('@/api/workshop-part-requests')
vi.mock('@/api/workshop-part-lines')
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('SALES') }
})
vi.mock('@/components/data-table/DataTable', () => ({ DataTable: () => null }))
vi.mock('@/features/workshop/components/WorkshopOrderPickDrawer', () => ({ WorkshopOrderPickDrawer: () => null }))
vi.mock('@/features/workshop/components/PickQueueHeaderActions', () => ({
  PickQueueHeaderActions: () => null,
  PART_REQUESTS_SECTION_ID: 'part-requests',
}))

const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>

const cancelledOrder = pickListRow({
  id: 'order-9',
  order_number: 'WO-2026-0102',
  status: 'CANCELLED',
  pick_stage: 'RETURN',
  staging_location_id: 'tote-1',
  box_to_return: true,
})
const partRequest = {
  lineItemId: 'line-1',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0003',
  taskId: 'task-1',
  taskTitle: 'Service',
  itemNo: 'WB-1009',
  description: 'Wischerblatt',
  qty: 1,
  requestedAt: '2026-03-01T08:00:00.000Z',
}

function setData({ requests, orders }: { requests: unknown[]; orders: unknown[] }) {
  const requestResult = { data: requests, isError: false }
  const listResult = { data: { data: orders, meta: { pageCount: 1 } }, isLoading: false }
  mocked(partRequestsApi.useWorkshopPartRequests).mockReturnValue(requestResult)
  mocked(workshopApi.useWorkshopPickList).mockReturnValue(listResult)
}

const paletteActionIds = () => getSelectionPaletteSections().flatMap((section) => section.items.map((item) => item.id))

const client = new QueryClient()
const page = () => (
  <QueryClientProvider client={client}>
    <MemoryRouter>
      <WorkshopPickList />
    </MemoryRouter>
  </QueryClientProvider>
)

describe('WorkshopPickList Cmd+K entries (AUT-4079)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await changeUiLanguage('de')
    mocked(locationsApi.useLocations).mockReturnValue({ data: [] })
    mocked(workshopApi.useWorkshopPickShortages).mockReturnValue({ data: undefined })
    mocked(workshopApi.useConfirmPickBoxReturned).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    mocked(partLinesApi.useCancelWorkshopPartRequest).mockReturnValue({ mutateAsync: vi.fn() })
    mocked(partRequestsApi.useSetWorkshopPartPickExclusion).mockReturnValue({ mutateAsync: vi.fn() })
  })
  afterEach(cleanup)

  it.each([
    ['the part requests load first', { requests: [partRequest], orders: [] }],
    ['the cancelled box loads first', { requests: [], orders: [cancelledOrder] }],
  ])('keeps both sets of entries when %s', async (_name, first) => {
    setData(first)
    const view = render(page())

    setData({ requests: [partRequest], orders: [cancelledOrder] })
    view.rerender(page())

    await waitFor(() =>
      expect(paletteActionIds().sort()).toEqual(
        ['workshopPartRequest.assign', 'workshopPartRequest.cancel', 'workshopPickQueue.boxReturned'].sort(),
      ),
    )
  })
})

describe('WorkshopPickList views (AUT-4092)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await changeUiLanguage('de')
    mocked(locationsApi.useLocations).mockReturnValue({ data: [] })
    mocked(workshopApi.useWorkshopPickShortages).mockReturnValue({ data: undefined })
    mocked(workshopApi.useConfirmPickBoxReturned).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    mocked(partLinesApi.useCancelWorkshopPartRequest).mockReturnValue({ mutateAsync: vi.fn() })
    mocked(workshopApi.useWorkshopStagedBoxes).mockReturnValue({ data: { data: [] } })
    setData({ requests: [], orders: [] })
  })
  afterEach(cleanup)

  it('switches between the open queue and the staged boxes', () => {
    render(page())
    expect(screen.queryByText('Keine Kisten bereitgelegt.')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: 'Bereitgelegt' }))

    expect(screen.getByText('Keine Kisten bereitgelegt.')).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'Morgen' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: 'Offen' }))

    expect(screen.getByRole('radio', { name: 'Morgen' })).toBeInTheDocument()
  })
})
