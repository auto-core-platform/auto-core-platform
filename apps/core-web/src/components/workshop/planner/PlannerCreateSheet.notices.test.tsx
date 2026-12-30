import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as noticesApi from '@/api/vehicle-notices'
import * as workshopApi from '@/api/workshop'
import { accessForRole } from '@/access/test-access'
import { usePlannerSlotDayData } from '@/features/workshop/planner/usePlannerSlotDayData'
import type { PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import { PlannerCreateSheet, type PlannerCreatePrefill } from './PlannerCreateSheet'

vi.mock('@/api/workshop')
vi.mock('@/api/vehicle-notices')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('SALES') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-wien' } }) }))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: [] }) }))
vi.mock('@/features/workshop/planner/usePlannerSlotDayData')
vi.mock('@/features/workshop/planner/usePlannerVehiclePrefill', () => ({
  usePlannerVehiclePrefill: (_id: string | undefined, onLoaded: (vehicle: PlannerSearchVehicle) => void) => {
    useEffect(() => {
      onLoaded({ id: 'veh-1', make: 'VW', model: 'Golf', customer: { id: 'cust-1' } } as PlannerSearchVehicle)
    }, [onLoaded])
  },
}))

const copy = deWorkshop.planner.createSheet
const noticeCopy = deWorkshop.vehicleNotices
const createOrder = vi.fn()

const notice = (id: string, type: 'RECALL' | 'CAMPAIGN', overrides: Partial<noticesApi.VehicleNotice> = {}) =>
  ({
    id,
    vehicle_id: 'veh-1',
    type,
    title: `Synthetic ${id}`,
    body: null,
    status: 'OPEN',
    external_ref: id.toUpperCase(),
    workshop_order_id: null,
    workshop_order_number: null,
    ...overrides,
  }) as noticesApi.VehicleNotice

function mockNotices(data: noticesApi.VehicleNotice[] | undefined) {
  vi.mocked(noticesApi.useVehicleNotices).mockReturnValue({
    data: data ? { data, open_count: data.length } : undefined,
  } as never)
}

function renderSheet(extra: PlannerCreatePrefill = {}) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <PlannerCreateSheet
          open
          onOpenChange={vi.fn()}
          prefill={{
            bayId: 'bay-1',
            scheduledStartAt: '2026-12-11T08:00:00.000Z',
            scheduledEndAt: '2026-12-11T09:00:00.000Z',
            ...extra,
          }}
          bays={[{ id: 'bay-1', name: 'Bühne 1' }]}
          timezone="Europe/Vienna"
          openings={[]}
          holidays={[]}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const save = () => fireEvent.click(screen.getAllByRole('button', { name: copy.createButton })[0]!)
const taskBoxes = () => screen.queryAllByRole('checkbox', { name: noticeCopy.takeAsTask })

describe('PlannerCreateSheet open recalls and campaigns (AUT-3682)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await ensureNamespaceLoaded('workshop')
    vi.mocked(usePlannerSlotDayData).mockReturnValue({ status: 'ready', bookings: [], employeesAway: [], onlineRequests: [], retry: vi.fn() })
    vi.mocked(workshopApi.usePayerProposal).mockReturnValue({ data: undefined, isError: false } as never)
    vi.mocked(workshopApi.useWorkshopResources).mockReturnValue({ data: { mechanics: [], bays: [] } } as never)
    for (const hook of [workshopApi.useWorkshopOrder, workshopApi.useWorkshopOrders, workshopApi.useWorkshopSearch]) {
      vi.mocked(hook).mockReturnValue({ data: undefined, isLoading: false } as never)
    }
    for (const hook of [workshopApi.useAssignBoard, workshopApi.useUpdateWorkshopOrder]) {
      vi.mocked(hook).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    }
    createOrder.mockResolvedValue({ id: 'order-1', order_number: 'WO-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    vi.mocked(noticesApi.addNoticeTask).mockResolvedValue({ id: 'task-1' })
  })

  afterEach(cleanup)

  it('WHEN the vehicle has an open recall and campaign THEN both show, only the recall is checked and becomes a task', async () => {
    mockNotices([notice('recall', 'RECALL'), notice('campaign', 'CAMPAIGN')])
    renderSheet()

    expect(screen.getByText('Synthetic recall')).toBeInTheDocument()
    expect(screen.getByText('Synthetic campaign')).toBeInTheDocument()
    expect(taskBoxes().map((box) => box.getAttribute('aria-checked'))).toEqual(['true', 'false'])

    save()
    await waitFor(() => expect(noticesApi.addNoticeTask).toHaveBeenCalledWith('order-1', 'recall'))
    expect(noticesApi.addNoticeTask).toHaveBeenCalledTimes(1)
  })

  it('WHEN a case is already planned THEN it names that order and offers no task', () => {
    mockNotices([notice('recall', 'RECALL', { workshop_order_id: 'order-9', workshop_order_number: 'WO-2026-0009' })])
    renderSheet()

    expect(screen.getByText(noticeCopy.plannedOn.replace('{{orderNumber}}', 'WO-2026-0009'))).toBeInTheDocument()
    expect(taskBoxes()).toHaveLength(0)
  })

  it('WHEN the sheet is opened for a campaign THEN it is checked and added once', async () => {
    mockNotices([notice('campaign', 'CAMPAIGN')])
    renderSheet({ vehicleId: 'veh-1', noticeId: 'campaign' })

    expect(taskBoxes()[0]).toHaveAttribute('aria-checked', 'true')
    save()
    await waitFor(() => expect(noticesApi.addNoticeTask).toHaveBeenCalledWith('order-1', 'campaign'))
    expect(noticesApi.addNoticeTask).toHaveBeenCalledTimes(1)
  })

  it('WHEN the loaded notices do not list the case the sheet was opened for THEN it is still added', async () => {
    mockNotices([])
    renderSheet({ vehicleId: 'veh-1', noticeId: 'campaign' })

    save()
    await waitFor(() => expect(noticesApi.addNoticeTask).toHaveBeenCalledWith('order-1', 'campaign'))
  })

  it('WHEN the notices have not loaded THEN the case the sheet was opened for is still added', async () => {
    mockNotices(undefined)
    renderSheet({ vehicleId: 'veh-1', noticeId: 'campaign' })

    save()
    await waitFor(() => expect(noticesApi.addNoticeTask).toHaveBeenCalledWith('order-1', 'campaign'))
  })

  it('WHEN the recall is unchecked THEN no task is added', async () => {
    mockNotices([notice('recall', 'RECALL')])
    renderSheet()

    fireEvent.click(taskBoxes()[0]!)
    save()
    await waitFor(() => expect(createOrder).toHaveBeenCalled())
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(noticesApi.addNoticeTask).not.toHaveBeenCalled()
  })

  it('WHEN the vehicle has no open case THEN the sheet shows no notice box', () => {
    mockNotices([])
    renderSheet()

    expect(screen.queryByTestId('vehicle-notice-banner')).not.toBeInTheDocument()
  })

  it('WHEN adding the task fails THEN the order stays and the missing task is named', async () => {
    mockNotices([notice('recall', 'RECALL')])
    vi.mocked(noticesApi.addNoticeTask).mockRejectedValueOnce(new Error('boom'))
    renderSheet()

    save()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Synthetic recall')))
    expect(createOrder).toHaveBeenCalledTimes(1)
  })
})
