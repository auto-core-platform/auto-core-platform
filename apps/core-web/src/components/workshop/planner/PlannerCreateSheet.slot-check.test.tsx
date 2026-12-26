import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import { accessForRole } from '@/access/test-access'
import { usePlannerSlotDayData, type PlannerSlotCheckStatus } from '@/features/workshop/planner/usePlannerSlotDayData'
import type { PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'
import { deWorkshop } from '@/test/de-workshop'
import { PlannerCreateSheet } from './PlannerCreateSheet'

vi.mock('@/api/workshop')
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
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
const PREFILL = { bayId: 'bay-1', scheduledStartAt: '2026-12-11T08:00:00.000Z', scheduledEndAt: '2026-12-11T09:00:00.000Z' }

function renderSheet(status: PlannerSlotCheckStatus) {
  vi.mocked(usePlannerSlotDayData).mockReturnValue({ status, bookings: [], employeesAway: [], retry: vi.fn() })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <PlannerCreateSheet
          open
          onOpenChange={vi.fn()}
          prefill={PREFILL}
          bays={[{ id: 'bay-1', name: 'Bühne 1' }]}
          timezone="Europe/Vienna"
          openings={[]}
          holidays={[]}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const saveButtons = () => screen.getAllByRole('button', { name: copy.createButton })

describe('PlannerCreateSheet while the chosen dates are checked (AUT-4119)', () => {
  beforeEach(() => {
    vi.mocked(workshopApi.usePayerProposal).mockReturnValue({ data: undefined, isError: false } as never)
    vi.mocked(workshopApi.useWorkshopResources).mockReturnValue({
      data: { mechanics: [], bays: [] },
    } as unknown as ReturnType<typeof workshopApi.useWorkshopResources>)
    for (const hook of [workshopApi.useWorkshopOrder, workshopApi.useWorkshopOrders, workshopApi.useWorkshopSearch]) {
      vi.mocked(hook).mockReturnValue({ data: undefined, isLoading: false } as never)
    }
    for (const hook of [workshopApi.useCreateWorkshopOrder, workshopApi.useAssignBoard, workshopApi.useUpdateWorkshopOrder]) {
      vi.mocked(hook).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    }
  })

  afterEach(cleanup)

  it('WHEN the check is running THEN saving is off and says why', () => {
    renderSheet('loading')

    for (const button of saveButtons()) expect(button).toBeDisabled()
    expect(screen.getAllByText(copy.reason.checking)).not.toHaveLength(0)
  })

  it('WHEN the check is done THEN saving is on', () => {
    renderSheet('ready')

    for (const button of saveButtons()) expect(button).toBeEnabled()
  })

  it('WHEN the window is too long to check THEN the sheet says so and saving stays on', () => {
    renderSheet('tooLong')

    expect(screen.getByTestId('planner-slot-unchecked')).toHaveTextContent(copy.slotCheck.tooLong)
    for (const button of saveButtons()) expect(button).toBeEnabled()
  })
})

describe('PlannerCreateSheet payer at booking (AUT-4623)', () => {
  const createOrder = vi.fn()

  beforeEach(() => {
    createOrder.mockReset().mockResolvedValue({ id: 'wo-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    vi.mocked(workshopApi.usePayerProposal).mockReturnValue({
      isError: false,
      data: {
        proposed_customer_id: 'leasing',
        source: 'VEHICLE',
        vehicle_payer: { customer_id: 'leasing', name: 'Leasing GmbH', missing_fields: [], role: 'LEASING' },
        customer_default: null,
        expired: null,
      },
    } as never)
  })

  afterEach(cleanup)

  it('WHEN the car has a leasing payer THEN the sheet names it before saving and sends the pick of the user', async () => {
    renderSheet('ready')

    expect(screen.getByTestId('order-payer-current')).toHaveTextContent('Leasing GmbH')
    fireEvent.click(screen.getByRole('radio', { name: deWorkshop.payer.customerPays }))
    fireEvent.click(saveButtons()[0])

    await waitFor(() => expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ billToCustomerId: null })))
  })
})

describe('PlannerCreateSheet vehicle with an open order (AUT-4395)', () => {
  const createOrder = vi.fn()
  const openOrder = () =>
    Object.assign(new Error('Vehicle already has active order WO-2026-0007'), {
      status: 409,
      data: { code: 'VEHICLE_HAS_ACTIVE_ORDER', orderId: 'order-live', orderNumber: 'WO-2026-0007' },
    })

  beforeEach(() => {
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    vi.mocked(workshopApi.usePayerProposal).mockReturnValue({ data: undefined, isError: false } as never)
  })

  afterEach(cleanup)

  it('WHEN the create names an open order THEN the sheet warns and only the confirmation sends it', async () => {
    createOrder.mockReset().mockRejectedValueOnce(openOrder()).mockResolvedValue({ id: 'wo-2' })
    renderSheet('ready')

    fireEvent.click(saveButtons()[0])
    const warning = await screen.findByTestId('planner-second-order')
    expect(warning).toHaveTextContent(deWorkshop.orderIntake.activeOrderConflict.replace('{{orderNumber}}', 'WO-2026-0007'))
    expect(createOrder.mock.calls[0][0]).not.toHaveProperty('confirmedOpenOrderIds')

    fireEvent.click(screen.getByRole('button', { name: deWorkshop.orderIntake.createSecondOrder }))
    await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(2))
    expect(createOrder.mock.calls[1][0]).toMatchObject({ confirmedOpenOrderIds: ['order-live'] })
  })

  async function openWarning() {
    createOrder.mockReset().mockRejectedValueOnce(openOrder()).mockResolvedValue({ id: 'wo-2' })
    renderSheet('ready')
    fireEvent.click(saveButtons()[0])
    await screen.findByTestId('planner-second-order')
    return screen.getByRole('button', { name: deWorkshop.orderIntake.createSecondOrder })
  }

  it('WHEN the start date text is no date THEN the confirmation sends nothing', async () => {
    const confirm = await openWarning()

    fireEvent.change(screen.getByRole('textbox', { name: copy.start }), { target: { value: '31.11.2026' } })
    fireEvent.click(confirm)

    expect(createOrder).toHaveBeenCalledTimes(1)
  })

  it('WHEN saving is off THEN the confirmation is off too', async () => {
    const confirm = await openWarning()

    vi.mocked(usePlannerSlotDayData).mockReturnValue({ status: 'loading', bookings: [], employeesAway: [], retry: vi.fn() })
    fireEvent.change(screen.getByLabelText(copy.reportedIssue), { target: { value: 'Bremsen' } })

    expect(confirm).toBeDisabled()
  })
})
