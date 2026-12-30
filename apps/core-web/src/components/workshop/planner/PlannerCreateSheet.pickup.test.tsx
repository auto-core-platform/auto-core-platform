import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import { accessForRole } from '@/access/test-access'
import { usePlannerSlotDayData } from '@/features/workshop/planner/usePlannerSlotDayData'
import type { PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import { PlannerCreateSheet, type PlannerCreatePrefill } from './PlannerCreateSheet'

vi.mock('@/api/workshop')
vi.mock('@/api/vehicle-notices', () => ({ useVehicleNotices: () => ({ data: undefined }) }))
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
const createOrder = vi.fn()

function renderSheet(prefill: PlannerCreatePrefill = {}) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <PlannerCreateSheet
          open
          onOpenChange={vi.fn()}
          prefill={{ bayId: 'bay-1', scheduledStartAt: '2026-12-11T08:00:00.000Z', scheduledEndAt: '2026-12-11T10:00:00.000Z', ...prefill }}
          bays={[{ id: 'bay-1', name: 'Bühne 1' }]}
          timezone="Europe/Vienna"
          openings={[]}
          holidays={[]}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const saveButton = () => screen.getAllByRole('button', { name: copy.createButton })[0]!
const pickupDate = () => screen.getByLabelText(copy.pickup.label)
const pickupTime = () => screen.getByLabelText(deWorkshop.startService.pickup.timeLabel)
const enter = (field: HTMLElement, value: string) => {
  fireEvent.change(field, { target: { value } })
  fireEvent.blur(field)
}
const sentPayload = async () => {
  fireEvent.click(saveButton())
  await waitFor(() => expect(createOrder).toHaveBeenCalled())
  return createOrder.mock.calls[0]![0] as Record<string, unknown>
}

describe('PlannerCreateSheet promised pickup (AUT-4130)', () => {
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
  })

  afterEach(cleanup)

  it('WHEN nothing is entered THEN the appointment saves without a pickup time', async () => {
    renderSheet()

    expect(await sentPayload()).not.toHaveProperty('pickupPromisedAt')
  })

  it('WHEN the end suggestion is taken THEN the end of the appointment is sent as pickup time', async () => {
    renderSheet()

    fireEvent.click(screen.getByRole('button', { name: copy.pickup.useEnd }))

    expect(screen.queryByRole('button', { name: copy.pickup.useEnd })).not.toBeInTheDocument()
    expect(screen.queryByText(copy.pickup.beforeEnd)).not.toBeInTheDocument()
    expect(await sentPayload()).toMatchObject({ pickupPromisedAt: '2026-12-11T10:00:00.000Z' })
  })

  it('WHEN the pickup is before the end of the appointment THEN a hint shows and saving stays possible', async () => {
    renderSheet()

    enter(pickupDate(), '11.12.2026')
    enter(pickupTime(), '10:00')

    expect(screen.getByText(copy.pickup.beforeEnd)).toBeInTheDocument()
    expect(await sentPayload()).toMatchObject({ pickupPromisedAt: '2026-12-11T09:00:00.000Z' })
  })

  it('WHEN only a pickup time without a date is typed THEN saving waits and says why', () => {
    renderSheet()

    enter(pickupTime(), '16:00')

    expect(saveButton()).toBeDisabled()
    expect(screen.getAllByText(copy.reason.pickup).length).toBeGreaterThan(0)
  })

  it('WHEN a pickup is typed and the sheet is closed THEN it asks before dropping it', async () => {
    renderSheet()

    enter(pickupTime(), '16:00')
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }))

    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
  })

  it('WHEN an existing order is scheduled THEN no pickup field shows', () => {
    renderSheet({ orderId: 'order-9' })

    expect(screen.queryByTestId('planner-pickup')).not.toBeInTheDocument()
  })
})
