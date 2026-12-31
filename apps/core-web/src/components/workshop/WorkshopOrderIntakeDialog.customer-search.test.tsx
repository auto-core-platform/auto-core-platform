import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import * as vehiclesApi from '@/api/vehicles'
import { deWorkshop } from '@/test/de-workshop'
import { WorkshopOrderIntakeDialog } from './WorkshopOrderIntakeDialog'

const oi = deWorkshop.orderIntake

vi.mock('@/components/customers/OverdueInvoicesHint', () => ({ IntakePaymentHint: () => null }))
vi.mock('@/api/workshop')
vi.mock('@/api/workshop-intake-undo', () => ({ useUndoIntake: () => ({ mutateAsync: vi.fn(), isPending: false }) }))
vi.mock('@/api/vehicles')
vi.mock('@/api/useFinance', () => ({ useFinanceSettings: () => ({ data: undefined }) }))
vi.mock('@/api/payer-availability', () => ({ usePayerAvailability: () => ({ data: undefined }) }))
vi.mock('./IntakeWhoPays', () => ({ IntakeWhoPays: () => null }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/components/vehicles/VehicleNoticeBanner', () => ({ VehicleNoticeBanner: () => null }))
vi.mock('@/features/workshop/use-intake-notice-tasks', async (importActual) => ({
  ...(await importActual<typeof import('@/features/workshop/use-intake-notice-tasks')>()),
  useIntakeNoticeTasks: () => ({
    selection: { candidateIds: new Set<string>(), isChecked: () => false, onToggle: () => undefined },
    attach: vi.fn().mockResolvedValue(undefined),
    reset: () => undefined,
  }),
}))
vi.mock('@/pages/workshop/IntakeAssignOwner', () => ({
  useCanAssignIntakeOwner: () => true,
  useIntakeAssignOwner: () => ({ openAssign: vi.fn(), assignDialog: null }),
}))
vi.mock('@/features/workshop/intake-loaner', () => ({
  useIntakeLoaner: () => ({ allowed: false, requested: false, setRequested: vi.fn(), pending: false, book: vi.fn().mockResolvedValue(true) }),
}))
vi.mock('@/api/customers', () => ({
  useCustomer: () => ({ data: undefined }),
  useUpdateCustomer: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCustomers: () => ({ data: { data: [] }, isLoading: false }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ to, children, ...props }: { to: string; children: import('react').ReactNode }) => <a href={to} {...props}>{children}</a>,
}))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { activeRole: 'SERVICE_ADVISOR', effectiveCapabilities: { pickerl57a: false } } }),
}))

const ADDRESS = { address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' }
const MAX = { id: 'customer-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', phone: '+43 664 1234567', ...ADDRESS }
const EVA = { id: 'customer-2', type: 'PRIVATE', first_name: 'Eva', last_name: 'Muster', phone: '+43 660 7654321', ...ADDRESS }
const GOLF = { id: 'vehicle-1', make: 'Volkswagen', model: 'Golf VII', year: 2018, vin: 'VWZZZ12345678901', plate: 'W-12345AB' }
const OCTAVIA = { id: 'vehicle-2', make: 'Skoda', model: 'Octavia', year: 2020, vin: null, plate: 'W-4824SK' }
const MAX_WITH_GOLF = { ...MAX, vehicles: [GOLF] }
const EVA_WITHOUT_CAR = { ...EVA, vehicles: [] }

type Hits = { vehicles: unknown[]; customers: unknown[] }
// Stable result objects, like the query cache.
const idleSearch = { data: undefined, isLoading: false, isError: false }

/** Opens the dialog and types `term`; only this term has the given answer. */
function openAndSearch(term: string, hits: Hits | 'loading' | 'failed', props: { pickerlMode?: boolean; onOpenChange?: (open: boolean) => void } = {}) {
  const answer = typeof hits === 'string'
    ? { data: undefined, isLoading: hits === 'loading', isError: hits === 'failed' }
    : { data: { data: hits }, isLoading: false, isError: false }
  vi.mocked(workshopApi.useWorkshopSearch).mockImplementation(((query: string) => (query === term ? answer : idleSearch)) as never)
  render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} {...props} />)
  const input = screen.getByLabelText(oi.searchLabel)
  fireEvent.change(input, { target: { value: term } })
  return input
}

function fillIntakeValues() {
  fireEvent.change(screen.getByLabelText(oi.odometerPlaceholder), { target: { value: '12000' } })
  fireEvent.change(screen.getByLabelText(oi.fuelPlaceholder), { target: { value: '50' } })
}

function mockCreateOrder() {
  const createOrder = vi.fn().mockResolvedValue({ id: 'order-1' })
  vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
  return createOrder
}

const golfHit = () => screen.findByRole('button', { name: /W-12345AB/ })
const newVehicleForEva = () => screen.findByRole('button', { name: oi.newVehicleFor.replace('{{name}}', 'Eva Muster') })

describe('WorkshopOrderIntakeDialog – customer search (AUT-4824)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const idle = { mutateAsync: vi.fn(), isPending: false }
    const noVehicle = { data: undefined }
    vi.mocked(vehiclesApi.useVehicle).mockReturnValue(noVehicle as never)
    vi.mocked(vehiclesApi.useSetVehiclePayer).mockReturnValue(idle as never)
    vi.mocked(workshopApi.useVehicleOpenOrders).mockReturnValue({ data: { orders: [] }, isError: false } as never)
    vi.mocked(workshopApi.usePayerProposal).mockReturnValue({ data: undefined, isError: false } as never)
    vi.mocked(workshopApi.useWorkshopOrders).mockReturnValue({ data: { data: [] }, isLoading: false, refetch: vi.fn() } as never)
    vi.mocked(workshopApi.useLastKnownOdometer).mockReturnValue({ data: undefined } as never)
    vi.mocked(workshopApi.useRegisterIntake).mockReturnValue(idle as never)
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue(idle as never)
    vi.mocked(workshopApi.useRegistrationIntakeOrder).mockReturnValue(idle as never)
  })

  afterEach(() => cleanup())

  it.each(['Max Mustermann', 'uster', '0664 1234567'])('lists the cars of the customer found by "%s" and creates the order for the picked one', async (term) => {
    const createOrder = mockCreateOrder()
    openAndSearch(term, { vehicles: [], customers: [MAX_WITH_GOLF] })

    const hit = await golfHit()
    expect(hit).toHaveTextContent(/^Max Mustermann\s*W-12345AB · 2018 Volkswagen Golf VII\s*\+43 664 1234567$/)
    expect(hit).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(hit)
    expect(hit).toHaveAttribute('aria-pressed', 'true')

    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    await waitFor(() => expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ vehicleId: 'vehicle-1', customerId: 'customer-1' })))
  })

  it('lists a car found by plate and by customer once, before the other cars', async () => {
    openAndSearch('W-', { vehicles: [{ ...OCTAVIA, customer: EVA }, { ...GOLF, customer: MAX }], customers: [MAX_WITH_GOLF] })

    await golfHit()
    const cars = screen.getAllByRole('button', { name: /W-12345AB|W-4824SK/ })
    expect(cars).toHaveLength(2)
    expect(cars[0]).toHaveTextContent('W-12345AB')
    expect(cars[1]).toHaveTextContent(oi.customerLabel.replace('{{name}}', 'Eva Muster'))
  })

  it('registers a new vehicle for a found customer without a car, nothing typed again', async () => {
    const register = vi.fn().mockResolvedValue({ id: 'vehicle-9', customer: { id: 'customer-2' } })
    vi.mocked(workshopApi.useRegisterIntake).mockReturnValue({ mutateAsync: register, isPending: false } as never)
    const createOrder = mockCreateOrder()
    openAndSearch('Muster', { vehicles: [], customers: [EVA_WITHOUT_CAR] })
    fireEvent.click(await newVehicleForEva())

    expect(screen.getByRole('tab', { name: oi.tabNewVehicle })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByLabelText(oi.vinPlaceholder)).toHaveFocus()
    expect(screen.getByLabelText(oi.searchCustomersLabel)).toHaveValue('Muster')

    fireEvent.change(screen.getByLabelText(oi.platePlaceholder), { target: { value: 'W-1' } })
    fireEvent.change(screen.getByLabelText(oi.makePlaceholder), { target: { value: 'Skoda' } })
    fireEvent.change(screen.getByLabelText(oi.modelPlaceholder), { target: { value: 'Fabia' } })
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    await waitFor(() => expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ vehicleId: 'vehicle-9', customerId: 'customer-2' })))
    expect(register).toHaveBeenCalledWith({ customerId: 'customer-2', plate: 'W-1', make: 'Skoda', model: 'Fabia' })
  })

  it('closes without a question after "Neues Fahrzeug" while nothing is typed', async () => {
    const onOpenChange = vi.fn()
    openAndSearch('Muster', { vehicles: [], customers: [EVA_WITHOUT_CAR] }, { onOpenChange })
    fireEvent.click(await newVehicleForEva())
    fireEvent.click(screen.getByRole('button', { name: oi.cancel }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('says "Keine Fahrzeuge gefunden" when neither a car nor a customer matches', async () => {
    openAndSearch('Xyz', { vehicles: [], customers: [] })
    // Typed, but not searched yet: no answer to show.
    expect(screen.queryByText(oi.noVehicles)).not.toBeInTheDocument()

    expect(await screen.findByText(oi.noVehicles)).toBeInTheDocument()
  })

  it('does not say so before anything is typed, nor for a changed term that is not searched yet', async () => {
    const input = openAndSearch('Xyz', { vehicles: [], customers: [] })
    await screen.findByText(oi.noVehicles)

    fireEvent.change(input, { target: { value: 'Xyzz' } })
    expect(screen.queryByText(oi.noVehicles)).not.toBeInTheDocument()
    fireEvent.change(input, { target: { value: '' } })
    await waitFor(() => expect(workshopApi.useWorkshopSearch).toHaveBeenLastCalledWith(''))
    expect(screen.queryByText(oi.noVehicles)).not.toBeInTheDocument()
  })

  it('says that the search failed, not that nothing exists', async () => {
    openAndSearch('Muster', 'failed')

    expect(await screen.findByRole('alert')).toHaveTextContent(oi.searchFailed)
    expect(screen.queryByText(oi.noVehicles)).not.toBeInTheDocument()
  })

  it('tells two cars of a customer without a plate apart by the VIN', async () => {
    const cars = ['VWZZZ00000000001', 'VWZZZ00000000002'].map((vin) => ({ ...GOLF, id: vin, vin, plate: null }))
    openAndSearch('Muster', { vehicles: [], customers: [{ ...MAX, vehicles: cars }] })

    expect(await screen.findByRole('button', { name: /VWZZZ00000000001/ })).toHaveTextContent('Golf VII')
    expect(screen.getByRole('button', { name: /VWZZZ00000000002/ })).toHaveTextContent('Golf VII')
  })

  it('does not say so for a customer without a car', async () => {
    openAndSearch('Muster', { vehicles: [], customers: [EVA_WITHOUT_CAR] })
    await newVehicleForEva()

    expect(screen.queryByText(oi.noVehicles)).not.toBeInTheDocument()
  })

  it('does not say so while the search is loading', async () => {
    openAndSearch('Muster', 'loading')
    await screen.findByText(oi.searching)

    expect(screen.queryByText(oi.noVehicles)).not.toBeInTheDocument()
  })

  it('takes the only car with Enter, never on its own', async () => {
    const input = openAndSearch('Mustermann', { vehicles: [], customers: [MAX_WITH_GOLF] })
    const hit = await golfHit()
    expect(hit).toHaveAttribute('aria-pressed', 'false')

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(hit).toHaveAttribute('aria-pressed', 'true')
  })

  it('does not take the only car with Enter next to a customer without a car; the arrows reach both', async () => {
    const input = openAndSearch('Muster', { vehicles: [], customers: [MAX_WITH_GOLF, EVA_WITHOUT_CAR] })
    const hit = await golfHit()

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(hit).toHaveAttribute('aria-pressed', 'false')

    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(hit).toHaveFocus()
    fireEvent.keyDown(hit, { key: 'ArrowDown' })
    expect(await newVehicleForEva()).toHaveFocus()
  })

  it('shows a customer without a car in the §57a dialog without "Neues Fahrzeug"', async () => {
    openAndSearch('Muster', { vehicles: [], customers: [EVA_WITHOUT_CAR] }, { pickerlMode: true })
    const row = await screen.findByTestId('intake-customer-without-vehicle')

    expect(row).toHaveTextContent('Eva Muster')
    expect(row).toHaveTextContent(deWorkshop.planner.createSheet.customerNoVehicle)
    expect(within(row).queryByRole('button')).not.toBeInTheDocument()
  })
})
