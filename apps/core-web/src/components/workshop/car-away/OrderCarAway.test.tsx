import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CarAwayState, CarAwayVisit } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { OrderCarAway } from './OrderCarAway'

const api = vi.hoisted(() => ({
  state: undefined as unknown,
  allowed: true,
  take: vi.fn(),
  arrival: vi.fn(),
  undo: vi.fn(),
  reads: vi.fn(),
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => ({ ready: true }) }))
vi.mock('@/features/actions/action-role-predicates', async (original) => ({
  ...(await original<typeof import('@/features/actions/action-role-predicates')>()),
  canUpdateWorkshopOrder: () => api.allowed,
}))
vi.mock('@/api/workshop', () => ({
  useCarAwayState: (_orderId: string, enabled: boolean) => {
    api.reads(enabled)
    return { data: enabled ? api.state : undefined }
  },
  useTakeCarAway: () => ({ mutate: api.take, isPending: false, error: null }),
  useCarArrival: () => ({ mutate: api.arrival, isPending: false, error: null }),
  useUndoCarAway: () => ({ mutate: api.undo, isPending: false }),
  useUpdateWorkshopOrder: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  useWorkshopResources: () => ({ data: { bays: [], mechanics: [] } }),
}))

const order = {
  id: 'wo-1',
  status: 'IN_PROGRESS',
  customer: { first_name: 'Max', last_name: 'Muster', type: 'PRIVATE' },
} as unknown as WorkshopOrder

const visit: CarAwayVisit = {
  id: 'visit-1',
  plannedStartAt: null,
  plannedEndAt: null,
  bayName: 'Bühne 1',
  mechanicName: null,
  leftAt: new Date().toISOString(),
  leftOdometer: 1010,
  reason: 'PART_MISSING',
  reasonNote: null,
  takenBy: 'Max Muster',
  drivable: true,
  safetyNote: null,
  managerReason: null,
  loanerReturns: null,
  returnedAt: null,
  returnedOdometer: null,
  odometerLowerReason: null,
  newDamageNote: null,
}

const here: CarAwayState = { carWithCustomerSince: null, loanerOut: false, callCustomer: false, visits: [] }
const away: CarAwayState = { ...here, carWithCustomerSince: new Date().toISOString(), callCustomer: true, visits: [visit] }

const renderControl = (extra: Partial<WorkshopOrder> = {}) =>
  render(
    <MemoryRouter>
      <OrderCarAway order={{ ...order, ...extra }} />
    </MemoryRouter>,
  )

beforeEach(() => {
  vi.clearAllMocks()
  api.state = here
  api.allowed = true
})

describe('OrderCarAway (AUT-4621)', () => {
  it('offers nothing to a member who may not change orders', () => {
    api.allowed = false
    renderControl()
    expect(screen.queryByTestId('order-car-away')).toBeNull()
  })

  it('asks the server nothing about an order that never left until a dialog opens', () => {
    renderControl()
    expect(api.reads).not.toHaveBeenCalledWith(true)
  })

  it('says why the car cannot be handed over yet', () => {
    renderControl()
    fireEvent.click(screen.getByRole('button', { name: 'Kunde nimmt das Auto mit' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Auto ausgeben' })).toBeDisabled()
    expect(within(dialog).getByText('Grund wählen')).toBeInTheDocument()
  })

  it('shows that the car is away, who to call and the visits', () => {
    api.state = away
    renderControl({ car_with_customer_since: away.carWithCustomerSince, has_car_visits: true })
    expect(screen.getByTestId('order-car-with-customer')).toHaveTextContent('Auto beim Kunden seit')
    expect(screen.getByTestId('order-call-customer')).toHaveTextContent('Kunden anrufen und Termin machen')
    expect(screen.getByTestId('order-visits')).toHaveTextContent('Bühne 1')
    expect(screen.getByTestId('order-visits')).toHaveTextContent('noch nicht geplant')
    expect(screen.queryByRole('button', { name: 'Kunde nimmt das Auto mit' })).toBeNull()
  })

  it('wants a reason before it records a lower mileage on arrival', () => {
    api.state = away
    renderControl({ car_with_customer_since: away.carWithCustomerSince, has_car_visits: true })
    fireEvent.click(screen.getByRole('button', { name: 'Auto ist wieder da' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Kilometerstand'), { target: { value: '900' } })
    const save = within(dialog).getByRole('button', { name: 'Ankunft speichern' })
    expect(save).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('Grund für weniger als 1010 km'), {
      target: { value: 'Tacho getauscht' },
    })
    fireEvent.click(save)
    expect(api.arrival).toHaveBeenCalledWith(
      expect.objectContaining({ odometer: 900, odometerLowerReason: 'Tacho getauscht' }),
      expect.anything(),
    )
  })

  it('undoes the departure', () => {
    api.state = away
    renderControl({ car_with_customer_since: away.carWithCustomerSince, has_car_visits: true })
    fireEvent.click(screen.getByRole('button', { name: 'Mitnahme zurücknehmen' }))
    expect(api.undo).toHaveBeenCalledWith(undefined, expect.objectContaining({ onSuccess: expect.any(Function) }))
  })
})
