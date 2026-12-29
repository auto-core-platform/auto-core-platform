import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import * as vehiclesApi from '@/api/vehicles'
import { toast } from 'sonner'
import { WorkshopOrderIntakeDialog } from './WorkshopOrderIntakeDialog'
import { createHttpError } from '@/lib/error-utils'
import { deWorkshop } from '@/test/de-workshop'
import { deCustomers } from '@/test/de-customers'
import deCommon from '../../../../../locales/de/common.json' with { type: 'json' }

const oi = deWorkshop.orderIntake
const ss = deWorkshop.startService
const missingFields = (...labels: string[]) => oi.blocked.customerFields.replace('{{fields}}', labels.join(', '))
const kmAndFuelMissing = missingFields(oi.odometerPlaceholder, oi.fuelPlaceholder)
const openWo20260007 = oi.openOrderNumber.replace('{{orderNumber}}', 'WO-2026-0007')

const mockNavigate = vi.fn()

vi.mock('@/components/customers/OverdueInvoicesHint', () => ({ IntakePaymentHint: () => null }))
const company = vi.hoisted(() => ({ countryIso: 'AT', pickerl: false }))
const session = vi.hoisted(() => ({ role: 'SERVICE_ADVISOR' }))
vi.mock('@/api/workshop')
const undoIntake = vi.hoisted(() => vi.fn())
vi.mock('@/api/workshop-intake-undo', () => ({ useUndoIntake: () => ({ mutateAsync: undoIntake, isPending: false }) }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
const attachNoticeTasks = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
vi.mock('@/components/vehicles/VehicleNoticeBanner', () => ({ VehicleNoticeBanner: () => null }))
vi.mock('@/features/workshop/use-intake-notice-tasks', async (importActual) => ({
  ...(await importActual<typeof import('@/features/workshop/use-intake-notice-tasks')>()),
  useIntakeNoticeTasks: () => ({
    selection: { candidateIds: new Set<string>(), isChecked: () => false, onToggle: () => undefined },
    attach: attachNoticeTasks,
    reset: () => undefined,
  }),
}))
vi.mock('@/api/vehicles')
// AUT-3911: "Wer zahlt?" is covered in IntakeWhoPays.test.tsx; off here.
vi.mock('@/api/useFinance', () => ({ useFinanceSettings: () => ({ data: undefined }) }))
vi.mock('@/api/payer-availability', () => ({ usePayerAvailability: () => ({ data: undefined }) }))
vi.mock('./IntakeWhoPays', () => ({ IntakeWhoPays: () => null }))
// The assign dialog needs access and query providers; its own flow is covered in the intake dashboard tests.
vi.mock('@/pages/workshop/IntakeAssignOwner', () => ({
  useCanAssignIntakeOwner: () => true,
  useIntakeAssignOwner: () => ({ openAssign: vi.fn(), assignDialog: null }),
}))
vi.mock('@/features/workshop/intake-loaner', () => ({
  useIntakeLoaner: () => ({ allowed: false, requested: false, setRequested: vi.fn(), pending: false, book: vi.fn().mockResolvedValue(true) }),
}))
// Stable result object: the dialog has an effect on the query data, a fresh object per render would loop.
const customerQuery = vi.hoisted(() => ({ data: { phone: '+43 660 1111111' } }))
vi.mock('@/api/customers', () => ({
  useCustomer: (id: string) => (id ? customerQuery : { data: undefined }),
  useUpdateCustomer: vi.fn(),
  useCustomers: () => ({
    data: { data: [{ id: 'customer-2', type: 'COMPANY', company_name: 'Zahler Zwei GmbH' }] },
    isLoading: false,
  }),
}))
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}))
vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ to, children, ...props }: { to: string; children: import('react').ReactNode }) => <a href={to} {...props}>{children}</a>,
}))
vi.mock('@/api/auth-session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/auth-session')>()
  return {
    ...actual,
    useAuthSession: () => ({
      data: {
        activeRole: session.role,
        companyCountryIso: company.countryIso,
        effectiveCapabilities: { pickerl57a: company.pickerl },
      },
    }),
  }
})

// AUT-1815: km and fuel are required and no longer prefilled, so a create needs them typed.
function fillIntakeValues() {
  fireEvent.change(document.getElementById('order-intake-odometer') as HTMLInputElement, { target: { value: '12000' } })
  fireEvent.change(document.getElementById('order-intake-fuel') as HTMLInputElement, { target: { value: '50' } })
}

// AUT-2479: a new quick-intake customer needs both names and Straße, PLZ, Ort.
function fillNewCustomer(values: { firstName?: string; lastName?: string; street?: string; zip?: string; city?: string } = {}) {
  const complete = { firstName: 'Pilot', lastName: 'Customer', street: 'Hauptstraße 1', zip: '1010', city: 'Wien', ...values }
  fireEvent.change(screen.getByLabelText(oi.firstName), { target: { value: complete.firstName } })
  fireEvent.change(screen.getByLabelText(oi.lastName), { target: { value: complete.lastName } })
  fireEvent.change(screen.getByLabelText(oi.street), { target: { value: complete.street } })
  fireEvent.change(screen.getByLabelText(oi.zip), { target: { value: complete.zip } })
  fireEvent.change(screen.getByLabelText(oi.city), { target: { value: complete.city } })
}

function discardInput() {
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: deCommon.discardChanges.confirm }))
}

const CLOSE_PATHS = {
  escape: () => fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' }),
  cancel: () => fireEvent.click(screen.getByRole('button', { name: oi.cancel })),
  close: () => fireEvent.click(screen.getByRole('button', { name: deCommon.actions.close })),
}

function mockScheduledOrders(orders: unknown[]) {
  vi.mocked(workshopApi.useWorkshopOrders).mockReturnValue({ data: { data: orders }, isLoading: false, refetch: vi.fn() } as never)
}

function scheduledOrder(offsetMs: number) {
  return {
    id: 'wo-1',
    vehicle_id: 'vehicle-1',
    order_number: 'WO-2026-0001',
    status: 'SCHEDULED',
    scheduled_start_at: new Date(Date.now() + offsetMs).toISOString(),
  }
}

describe('WorkshopOrderIntakeDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    session.role = 'SERVICE_ADVISOR'
    vi.mocked(workshopApi.useVehicleOpenOrders).mockReturnValue({ data: { orders: [] }, isError: false } as never)
    vi.mocked(workshopApi.usePayerProposal).mockReturnValue({ data: undefined, isError: false } as never)
    vi.mocked(vehiclesApi.useSetVehiclePayer).mockReturnValue({ mutateAsync: vi.fn() } as never)
    vi.mocked(workshopApi.useRegistrationIntakeOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)

    ;(workshopApi.useWorkshopSearch as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: {
        data: {
          vehicles: [
            {
              id: 'vehicle-1',
              tenant_id: 'tenant-1',
              make: 'Volkswagen',
              model: 'Golf VII',
              year: 2018,
              vin: 'VWZZZ12345678901',
              plate: 'W-12345AB',
              customer: {
                id: 'customer-1',
                first_name: 'Max',
                last_name: 'Mustermann',
                type: 'PRIVATE',
                address_street: 'Hauptstraße 1',
                address_zip: '1010',
                address_city: 'Wien',
                address_country: 'AT',
              },
            },
          ],
          customers: [],
        },
        meta: {
          total: 1,
          page: 1,
          limit: 100,
          totalPages: 1,
        },
      },
      isLoading: false,
    })

    mockScheduledOrders([])
    vi.mocked(workshopApi.useLastKnownOdometer).mockReturnValue({ data: undefined } as never)

    ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })

    ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: vi.fn().mockRejectedValue(new Error('Finance settings update failed')),
      isPending: false,
    })
    vi.mocked(vehiclesApi.useVehicle).mockReturnValue({
      data: {
        id: 'vehicle-1',
        plate: 'W-12345AB',
        year: 2018,
        make: 'Volkswagen',
        model: 'Golf VII',
        customer: {
          id: 'customer-1',
          first_name: 'Max',
          last_name: 'Mustermann',
          type: 'PRIVATE',
          address_street: 'Hauptstraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
        },
      },
    } as never)
  })

  afterEach(() => {
    cleanup()
  })

  it.each([
    ['without a contact person', '', '', 'Taxi Blitz GmbH', 'Taxi Blitz GmbH'],
    ['with a contact person', 'Karin', 'Leitner', 'Leitner Bau GmbH', 'Leitner Bau GmbH (Karin Leitner)'],
  ])('names a company %s in the hit and under the picked vehicle (AUT-3687)', (_case, first_name, last_name, company_name, expected) => {
    const vehicle = {
      id: 'vehicle-1',
      plate: 'W-12345AB',
      year: 2018,
      make: 'Volkswagen',
      model: 'Golf VII',
      customer: { id: 'customer-1', type: 'COMPANY', company_name, first_name, last_name },
    }
    vi.mocked(workshopApi.useWorkshopSearch).mockReturnValue({ data: { data: { vehicles: [vehicle], customers: [] } }, isLoading: false } as never)
    vi.mocked(vehiclesApi.useVehicle).mockReturnValue({ data: vehicle } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    const line = oi.customerLabel.replace('{{name}}', expected)

    const hit = screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i })
    expect(within(hit).getByText(line)).toBeInTheDocument()

    fireEvent.click(hit)
    expect(screen.getAllByText(line)).toHaveLength(2)
  })

  it('names the stored payer at reception, sends the pick and saves it on the car on request (AUT-4623)', async () => {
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
    const setPayer = vi.fn().mockResolvedValue({})
    vi.mocked(vehiclesApi.useSetVehiclePayer).mockReturnValue({ mutateAsync: setPayer } as never)
    const createOrder = vi.fn().mockResolvedValue({ id: 'o-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()

    expect(screen.getByTestId('order-payer-current')).toHaveTextContent('Leasing GmbH')
    fireEvent.click(screen.getByRole('radio', { name: deWorkshop.payer.customerPays }))
    fireEvent.click(screen.getByRole('checkbox', { name: deWorkshop.payer.forFuture }))
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    await waitFor(() => expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ billToCustomerId: null })))
    await waitFor(() => expect(setPayer).toHaveBeenCalledWith({ vehicleId: 'vehicle-1', customerId: 'customer-1' }))
  })

  it('names the open order right after the vehicle is picked, before anything is typed (AUT-4029)', async () => {
    vi.mocked(workshopApi.useVehicleOpenOrders).mockReturnValue({
      data: { orders: [{ id: 'wo-89', orderNumber: 'WO-2026-0089', status: 'INTAKE', siteName: 'Graz', activeSite: true }] },
      isError: false,
    } as never)
    const createTask = vi.fn().mockResolvedValue({ id: 'task-1' })
    vi.mocked(workshopApi.useCreateWorkshopTask).mockReturnValue({ mutateAsync: createTask, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    expect(screen.getByTestId('intake-vehicle-orders')).toHaveTextContent('WO-2026-0089')

    fireEvent.change(document.getElementById('order-intake-notes') as HTMLTextAreaElement, { target: { value: 'Bremsen quietschen' } })
    fireEvent.click(screen.getByRole('button', { name: oi.vehicleOrders.addTask }))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/workshop/orders/wo-89'))
    expect(createTask).toHaveBeenCalledWith({ orderId: 'wo-89', title: 'Bremsen quietschen' })
  })

  it('asks before "Öffnen" drops typed input and leaves only on "discard" (AUT-4029)', () => {
    vi.mocked(workshopApi.useVehicleOpenOrders).mockReturnValue({
      data: { orders: [{ id: 'wo-85', orderNumber: 'WO-2026-0085', status: 'COMPLETED', siteName: 'Graz', activeSite: true }] },
      isError: false,
    } as never)
    const onOpenChange = vi.fn()
    render(<WorkshopOrderIntakeDialog open onOpenChange={onOpenChange} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()

    fireEvent.click(screen.getByRole('link', { name: oi.vehicleOrders.view }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: deCommon.discardChanges.keep }))
    expect(document.getElementById('order-intake-odometer')).toHaveValue('12000')
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('link', { name: oi.vehicleOrders.view }))
    discardInput()
    expect(mockNavigate).toHaveBeenCalledWith('/workshop/orders/wo-85')
    expect(onOpenChange).toHaveBeenCalledTimes(1)
  })

  it('opens the other order without asking while nothing is typed (AUT-4029)', () => {
    vi.mocked(workshopApi.useVehicleOpenOrders).mockReturnValue({
      data: { orders: [{ id: 'wo-85', orderNumber: 'WO-2026-0085', status: 'COMPLETED', siteName: 'Graz', activeSite: true }] },
      isError: false,
    } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fireEvent.click(screen.getByRole('link', { name: oi.vehicleOrders.view }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(mockNavigate).toHaveBeenCalledWith('/workshop/orders/wo-85')
  })

  it('shows the last reading and submits an odometer with a thousands separator (AUT-1960)', async () => {
    vi.mocked(workshopApi.useLastKnownOdometer).mockReturnValue({
      data: { odometer: 82310, recordedAt: '2026-03-14T09:00:00.000Z', orderNumber: 'WO-3', source: 'ORDER' },
    } as never)
    const createOrder = vi.fn().mockResolvedValue({ id: 'o-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    const input = screen.getByLabelText(oi.odometerPlaceholder)
    expect(input).toHaveAttribute('inputmode', 'numeric')
    expect(screen.getByTestId('odometer-last-known')).toHaveTextContent('Zuletzt: 82.310 km am 14.03.2026 (WO-3)')
    fireEvent.change(input, { target: { value: '87.450' } })
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    await waitFor(() => expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ odometer: 87450 })))
  })

  it('requires confirmation before submitting a lower reading (AUT-1960)', async () => {
    vi.mocked(workshopApi.useLastKnownOdometer).mockReturnValue({
      data: { odometer: 82310, recordedAt: null, orderNumber: null, source: 'VEHICLE' },
    } as never)
    const createOrder = vi.fn().mockResolvedValue({ id: 'o-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    expect(screen.getByText(oi.odometerLower)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: oi.confirmSubmit }))
    expect(screen.getByRole('alert')).toHaveTextContent(oi.odometerConfirmed)
    expect(createOrder).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    await waitFor(() => expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ odometer: 12000 })))
  })

  it('creates an order without km and fuel when both are ticked "nicht ablesbar" (AUT-3912)', async () => {
    const createOrder = vi.fn().mockResolvedValue({ id: 'o-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fireEvent.click(screen.getByRole('checkbox', { name: oi.unreadableOdometer }))
    fireEvent.click(screen.getByRole('checkbox', { name: oi.unreadableFuel }))
    expect(document.getElementById('order-intake-odometer')).toBeDisabled()
    expect(document.getElementById('order-intake-fuel')).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    await waitFor(() => expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ odometerUnreadable: true, fuelLevelUnreadable: true })))
    expect(createOrder.mock.calls[0][0]).not.toHaveProperty('odometer')
    expect(createOrder.mock.calls[0][0]).not.toHaveProperty('fuelLevel')
  })

  it('asks for a confirmation before sending 0 km (AUT-3912)', async () => {
    const createOrder = vi.fn().mockResolvedValue({ id: 'o-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.change(screen.getByLabelText(oi.odometerPlaceholder), { target: { value: '0' } })
    expect(screen.getByText(oi.odometerZero)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: oi.confirmSubmit }))
    expect(createOrder).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    await waitFor(() => expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ odometer: 0 })))
  })

  it('rejects invalid text and shows no history or warning without a previous reading (AUT-1960)', () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    const input = screen.getByLabelText(oi.odometerPlaceholder)
    fireEvent.change(input, { target: { value: '12abc' } })
    expect(input).toHaveAccessibleDescription(oi.odometerInvalid)
    expect(screen.getByRole('button', { name: oi.createOrder })).toBeDisabled()
    expect(screen.queryByTestId('odometer-last-known')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('names a negative odometer (AUT-2464)', () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    const input = screen.getByLabelText(oi.odometerPlaceholder)
    fireEvent.change(input, { target: { value: '-5' } })
    expect(input).toHaveAccessibleDescription(oi.odometerNegative)
    expect(screen.getByRole('button', { name: oi.createOrder })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(oi.reason.odometerInvalid)
  })

  it('names a decimal fuel level as not whole and keeps the button disabled (AUT-2464)', () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    const fuel = document.getElementById('order-intake-fuel') as HTMLInputElement
    fireEvent.change(fuel, { target: { value: '50.5' } })
    expect(fuel).toHaveAccessibleDescription(oi.fuelWhole)
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(oi.reason.fuelRange)
    expect(screen.getByRole('button', { name: oi.createOrder })).toBeDisabled()
  })

  it('rejects a fuel level above 100 at the field and never sends it (AUT-2464)', () => {
    const createOrder = vi.fn().mockResolvedValue({ id: 'o-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    const fuel = document.getElementById('order-intake-fuel') as HTMLInputElement
    fireEvent.change(fuel, { target: { value: '999' } })
    expect(fuel.value).toBe('999')
    expect(fuel).toHaveAccessibleDescription(oi.fuelRange)
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(oi.reason.fuelRange)
    expect(screen.getByRole('button', { name: oi.createOrder })).toBeDisabled()
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('shows the backend error message when workshop order creation fails', async () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    expect(screen.queryByText(oi.descriptionPickerl)).not.toBeInTheDocument()
    expect(screen.getByLabelText(oi.searchLabel)).toHaveAttribute('placeholder', oi.searchPlaceholder)
    expect(screen.getByLabelText(oi.odometerPlaceholder)).not.toHaveAttribute('placeholder')
    expect(screen.getByLabelText(oi.fuelPlaceholder)).not.toHaveAttribute('placeholder')

    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    expect(await screen.findByTestId('intake-create-error')).toHaveTextContent(oi.toastCreateFailed)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('sends the reported issue and the internal note as separate fields and omits an empty note', async () => {
    const createOrder = vi.fn().mockResolvedValue({ id: 'o-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.change(screen.getByLabelText(oi.notesLabel), { target: { value: 'Bremsen quietschen' } })
    fireEvent.change(screen.getByLabelText(oi.internalNote), { target: { value: 'Kunde wartet' } })
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(1))
    expect(createOrder.mock.calls[0][0]).toMatchObject({ reportedIssue: 'Bremsen quietschen', notes: 'Kunde wartet' })
  })

  it('prefills the callback number and sends pickup, callback and approval limit (AUT-1962)', async () => {
    const createOrder = vi.fn().mockResolvedValue({ id: 'o-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    expect(await screen.findByLabelText(ss.callbackPhone)).toHaveValue('+43 660 1111111')
    fireEvent.change(screen.getByLabelText(ss.callbackPhone), { target: { value: '+43 660 2222222' } })
    fireEvent.change(screen.getByLabelText(ss.pickup.label), { target: { value: '10.12.2099' } })
    fireEvent.change(screen.getByLabelText(ss.approvalLimit), { target: { value: '200' } })
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(1))
    expect(createOrder.mock.calls[0][0]).toMatchObject({
      pickupPromisedAt: '2099-12-10T16:00:00.000Z',
      callbackPhone: '+43 660 2222222',
      approvalLimitCents: 20000,
    })
  })

  function openNewCustomer() {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.mouseDown(screen.getByRole('tab', { name: oi.tabNewVehicle }), { button: 0 })
    fireEvent.click(screen.getByRole('button', { name: oi.createNew }))
  }

  const typePhone = (value: string) => fireEvent.change(screen.getByLabelText(oi.phone), { target: { value } })

  it('lets the callback number follow the phone of a new customer and sends it (AUT-3928)', async () => {
    const register = vi.fn().mockResolvedValue({ id: 'vehicle-9', customer: { id: 'customer-9' } })
    const createOrder = vi.fn().mockResolvedValue({ id: 'o-9' })
    vi.mocked(workshopApi.useRegisterIntake).mockReturnValue({ mutateAsync: register, isPending: false } as never)
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    openNewCustomer()
    expect(screen.getByLabelText(ss.callbackPhone)).toHaveValue('')

    typePhone('+43 660 33')
    expect(screen.getByLabelText(ss.callbackPhone)).toHaveValue('+43 660 33')
    typePhone('+43 660 3333333')
    expect(screen.getByLabelText(ss.callbackPhone)).toHaveValue('+43 660 3333333')

    fireEvent.change(screen.getByLabelText(oi.vinPlaceholder), { target: { value: 'WVWZZZ1KZ6W000001' } })
    fireEvent.change(screen.getByLabelText(oi.makePlaceholder), { target: { value: 'VW' } })
    fireEvent.change(screen.getByLabelText(oi.modelPlaceholder), { target: { value: 'Golf' } })
    fireEvent.change(screen.getByLabelText(oi.yearPlaceholder), { target: { value: '2018' } })
    fillNewCustomer()
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(1))
    expect(createOrder.mock.calls[0][0]).toMatchObject({ callbackPhone: '+43 660 3333333' })
  })

  it.each([['+43 660 4444444'], ['']])('keeps the callback number "%s" once edited, whatever the phone becomes (AUT-3928)', (edited) => {
    openNewCustomer()
    typePhone('+43 660 3333333')
    fireEvent.change(screen.getByLabelText(ss.callbackPhone), { target: { value: edited } })
    typePhone('+43 660 5555555')

    expect(screen.getByLabelText(ss.callbackPhone)).toHaveValue(edited)
  })

  it('does not take the typed new-customer phone once an existing customer is chosen instead (AUT-3928)', () => {
    openNewCustomer()
    typePhone('+43 660 3333333')
    fireEvent.click(screen.getByRole('button', { name: oi.selectExisting }))

    expect(screen.getByLabelText(ss.callbackPhone)).toHaveValue('')
  })

  it('sends the optional appointment as a start/end pair (AUT-2407)', async () => {
    const createOrder = vi.fn().mockResolvedValue({ id: 'o-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    expect(screen.getAllByText(/Kunde: /).length).toBeGreaterThan(0)
    fireEvent.change(await screen.findByLabelText(ss.appointment.label), { target: { value: '10.12.2099' } })
    fireEvent.change(screen.getByLabelText(ss.appointment.timeLabel), { target: { value: '09:00' } })
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(1))
    expect(createOrder.mock.calls[0][0]).toMatchObject({
      scheduledStartAt: '2099-12-10T08:00:00.000Z',
      scheduledEndAt: '2099-12-10T09:00:00.000Z',
    })
  })

  it('creates a planned order for a future appointment without km and fuel (AUT-2836)', async () => {
    const createOrder = vi.fn().mockResolvedValue({ id: 'o-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} offerCheckIn />)

    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    const odometer = document.getElementById('order-intake-odometer') as HTMLInputElement
    const fuel = document.getElementById('order-intake-fuel') as HTMLInputElement
    expect(screen.getByRole('button', { name: oi.createOrder })).toBeDisabled()
    fireEvent.change(await screen.findByLabelText(ss.appointment.label), { target: { value: '10.12.2099' } })
    fireEvent.change(screen.getByLabelText(ss.appointment.timeLabel), { target: { value: '09:00' } })
    expect(odometer).toHaveAttribute('aria-required', 'false')
    expect(fuel).toHaveAttribute('aria-required', 'false')
    // The car is not in the shop, so there is no check-in to defer.
    expect(screen.queryByRole('button', { name: oi.checkInLater })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(1))
    const payload = createOrder.mock.calls[0][0]
    expect(payload).toMatchObject({ status: 'SCHEDULED', scheduledStartAt: '2099-12-10T08:00:00.000Z' })
    expect(payload).not.toHaveProperty('odometer')
    expect(payload).not.toHaveProperty('fuelLevel')
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/workshop/orders/o-1'))
  })

  it('still requires km and fuel when an appointment is accepted, even with a new "Termin ab" (AUT-2836)', async () => {
    mockScheduledOrders([scheduledOrder(2 * 24 * 3_600_000)])
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} initialVehicleId="vehicle-1" scheduledOrderId="wo-1" />)

    fireEvent.change(await screen.findByLabelText(ss.appointment.label), { target: { value: '10.12.2099' } })
    fireEvent.change(screen.getByLabelText(ss.appointment.timeLabel), { target: { value: '09:00' } })
    expect(document.getElementById('order-intake-odometer')).toHaveAttribute('aria-required', 'true')
    expect(document.getElementById('order-intake-fuel')).toHaveAttribute('aria-required', 'true')
    expect(screen.getByRole('button', { name: oi.takeOrder })).toBeDisabled()
    expect(screen.getByText(kmAndFuelMissing)).toBeInTheDocument()
  })

  it('shows the pickup in German date format, empty, whatever the browser locale (AUT-2639)', async () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    const date = await screen.findByLabelText(ss.pickup.label)
    expect(date).toHaveAttribute('type', 'text')
    expect(date).toHaveAttribute('placeholder', deCommon.dateField.placeholder)
    expect(date).toHaveValue('')
    expect(screen.getByLabelText(ss.pickup.timeLabel)).toHaveAttribute('placeholder', deCommon.timeField.placeholder)
  })

  it('fills the pickup field from the tomorrow quick pick (AUT-1962)', async () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: ss.pickup.tomorrow }))
    expect((screen.getByLabelText(ss.pickup.label) as HTMLInputElement).value).toMatch(/^\d{2}\.\d{2}\.\d{4}$/)
    expect(screen.getByLabelText(ss.pickup.timeLabel)).toHaveValue('17:00')
  })

  it('rejects a pickup in the past and an invalid limit without creating the order (AUT-1962)', async () => {
    const createOrder = vi.fn().mockResolvedValue({ id: 'o-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.change(screen.getByLabelText(ss.pickup.label), { target: { value: '01.01.2001' } })
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    expect(await screen.findByText(ss.pickup.past)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(ss.pickup.label), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText(ss.approvalLimit), { target: { value: 'abc' } })
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    expect(await screen.findByText(ss.limitInvalid)).toBeInTheDocument()
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('refuses a half-typed pickup date or time instead of sending the last valid pickup (AUT-2639)', async () => {
    const createOrder = vi.fn().mockResolvedValue({ id: 'o-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: ss.pickup.tomorrow }))
    const dateInput = screen.getByLabelText(ss.pickup.label)
    fireEvent.change(dateInput, { target: { value: '19.12.2' } })
    fireEvent.blur(dateInput)
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    expect(await screen.findByText(ss.pickup.invalid)).toBeInTheDocument()
    expect(dateInput).toHaveValue('19.12.2')
    expect(createOrder).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(ss.pickup.label), { target: { value: '10.12.2099' } })
    const timeInput = screen.getByLabelText(ss.pickup.timeLabel)
    fireEvent.change(timeInput, { target: { value: '25:00' } })
    fireEvent.blur(timeInput)
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    expect(await screen.findByText(ss.pickup.invalid)).toBeInTheDocument()
    expect(timeInput).toHaveValue('25:00')
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('fills the screen on a phone, stacks the tabs and keeps the actions in a pinned footer', () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toContain('max-sm:h-dvh')
    expect(dialog.className).toContain('max-sm:w-full')
    expect(screen.getByRole('tablist').className).toContain('grid-cols-1')

    const create = screen.getByRole('button', { name: oi.createOrder })
    expect(create.closest('.shrink-0')).not.toBeNull()
    expect(dialog.querySelector('.dialog-body')?.contains(create)).toBe(false)
  })

  it('marks km and fuel as required and shows the reason under a disabled create button until both are filled', async () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} initialVehicleId='vehicle-1' />)

    const create = await screen.findByRole('button', { name: oi.createOrder })
    await waitFor(() => expect(screen.getAllByText(/2018 Volkswagen Golf VII/i).length).toBeGreaterThan(1))
    const odometer = document.getElementById('order-intake-odometer') as HTMLInputElement
    const fuel = document.getElementById('order-intake-fuel') as HTMLInputElement
    expect(odometer).toHaveAttribute('aria-required', 'true')
    expect(fuel).toHaveAttribute('aria-required', 'true')
    expect(screen.getByText(oi.fuelPlaceholder).className).toContain("after:content-['*']")

    expect(create).toBeDisabled()
    expect(create).not.toHaveAttribute('title')
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(kmAndFuelMissing)
    expect(create).toHaveAccessibleDescription(kmAndFuelMissing)

    fireEvent.change(odometer, { target: { value: '12000' } })
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(oi.reason.fuel)

    fireEvent.change(fuel, { target: { value: '50' } })
    expect(create).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })

  it.each(['escape', 'cancel', 'close'] as const)('asks before %s drops typed input and keeps it on "keep" (AUT-3921)', (path) => {
    const onOpenChange = vi.fn()
    render(<WorkshopOrderIntakeDialog open onOpenChange={onOpenChange} />)
    fillIntakeValues()

    CLOSE_PATHS[path]()
    const confirm = screen.getByRole('alertdialog', { name: deCommon.discardChanges.title })
    expect(onOpenChange).not.toHaveBeenCalled()

    fireEvent.click(within(confirm).getByRole('button', { name: deCommon.discardChanges.keep }))
    expect(document.getElementById('order-intake-odometer')).toHaveValue('12000')
    expect(document.getElementById('order-intake-fuel')).toHaveValue(50)

    CLOSE_PATHS[path]()
    discardInput()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it.each([
    ['an untouched dialog', {}],
    ['a prefilled new vehicle', { initialTab: 'new-vehicle', initialSearch: 'WVWZZZ1KZ9W000001' } as const],
    ['a preselected vehicle', { initialVehicleId: 'vehicle-1' }],
  ])('closes %s without asking (AUT-3921)', (_case, props) => {
    const onOpenChange = vi.fn()
    // Only a preselected vehicle may load one; the shared mock would otherwise switch every dialog to it.
    if (!('initialVehicleId' in props)) vi.mocked(vehiclesApi.useVehicle).mockReturnValue({ data: undefined } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={onOpenChange} {...props} />)
    if ('initialTab' in props) expect(screen.getByLabelText(oi.vinPlaceholder)).toHaveValue(props.initialSearch)

    CLOSE_PATHS.escape()

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it.each([
    ['a new customer field', oi.firstName],
    ['a new vehicle field', oi.vinPlaceholder],
  ])('asks when only %s is filled, and not once it is cleared again (AUT-3921)', (_case, label) => {
    const onOpenChange = vi.fn()
    vi.mocked(vehiclesApi.useVehicle).mockReturnValue({ data: undefined } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={onOpenChange} initialTab="new-vehicle" />)
    const field = screen.getByLabelText(label)

    fireEvent.change(field, { target: { value: 'A' } })
    CLOSE_PATHS.escape()
    fireEvent.click(screen.getByRole('button', { name: deCommon.discardChanges.keep }))
    expect(onOpenChange).not.toHaveBeenCalled()

    fireEvent.change(field, { target: { value: '' } })
    CLOSE_PATHS.escape()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it.each([
    ['the problem description', () => screen.getByLabelText(oi.notesLabel)],
    ['the callback number', () => document.getElementById('callbackPhone') as HTMLElement],
    ['the approval limit', () => document.getElementById('approvalLimit') as HTMLElement],
    ['a pickup time without a date', () => screen.getByLabelText(deWorkshop.startService.pickup.timeLabel)],
    ['an appointment time without a date', () => screen.getByLabelText(deWorkshop.startService.appointment.timeLabel)],
  ])('asks when only %s is typed (AUT-3921)', (_case, field) => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    // A complete time: a half typed one already counts as invalid text.
    fireEvent.change(field(), { target: { value: '1430' } })
    CLOSE_PATHS.escape()

    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it.each(['cancel', 'escape'])('leaves the fuel level empty when reopened after %s (AUT-3920)', async (how) => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()

    if (how === 'cancel') fireEvent.click(screen.getByRole('button', { name: deCommon.actions.cancel }))
    else fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    discardInput()

    // The parent keeps the dialog mounted, so what is shown now is what the next open shows.
    await waitFor(() => expect(document.getElementById('order-intake-fuel')).toHaveValue(null))
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fireEvent.change(document.getElementById('order-intake-odometer') as HTMLInputElement, { target: { value: '12000' } })
    expect(screen.getByRole('button', { name: oi.createOrder })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(oi.reason.fuel)
  })

  it('leaves the fuel level empty after a successful create (AUT-3920)', async () => {
    const onOpenChange = vi.fn()
    const createOrder = vi.fn().mockResolvedValue({ id: 'order-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={onOpenChange} listCreateMode />)
    fireEvent.click(await screen.findByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()

    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(document.getElementById('order-intake-fuel')).toHaveValue(null)
  })

  it('sets the fuel level with one tap on the quick pick (AUT-3920)', async () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    const fuel = document.getElementById('order-intake-fuel') as HTMLInputElement
    const quickPick = await screen.findByRole('radiogroup', { name: oi.fuelQuickPick })

    for (const [key, percent] of [['empty', 0], ['quarter', 25], ['half', 50], ['threeQuarters', 75], ['full', 100]] as const) {
      fireEvent.click(within(quickPick).getByRole('radio', { name: deWorkshop.loaner.fuelStep[key] }))
      expect(fuel).toHaveValue(percent)
    }
    // Tapping the chosen step again keeps the value.
    fireEvent.click(within(quickPick).getByRole('radio', { name: deWorkshop.loaner.fuelStep.full }))
    expect(fuel).toHaveValue(100)
  })

  it('labels every Schnellanlage field and jumps to the first missing one from the reason line (AUT-3932)', async () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.mouseDown(screen.getByRole('tab', { name: oi.tabNewVehicle }), { button: 0 })
    fireEvent.click(await screen.findByRole('button', { name: oi.createNew }))

    for (const label of [oi.vinPlaceholder, oi.platePlaceholder, oi.makePlaceholder, oi.modelPlaceholder, oi.yearPlaceholder, oi.firstName, oi.lastName, oi.email, oi.phone, oi.street, oi.zip, oi.city, oi.internalNote]) {
      expect(screen.getByLabelText(label)).toBeVisible()
    }
    for (const label of [oi.vinPlaceholder, oi.platePlaceholder, oi.makePlaceholder, oi.modelPlaceholder]) {
      expect(screen.getByLabelText(label)).toHaveAttribute('aria-required', 'true')
    }
    const jumpsTo = (reason: string, label: string) => {
      fireEvent.click(within(screen.getByTestId('disabled-reason')).getByRole('button', { name: reason }))
      expect(screen.getByLabelText(label)).toHaveFocus()
    }
    const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

    // AUT-4044: every missing vehicle field is named; a single one keeps its own short line.
    jumpsTo(missingFields(`${oi.vinPlaceholder}/${oi.platePlaceholder}`, oi.makePlaceholder, oi.modelPlaceholder), oi.vinPlaceholder)
    type(oi.platePlaceholder, 'W-1')
    expect(screen.getByLabelText(oi.vinPlaceholder)).not.toHaveAttribute('aria-required')
    jumpsTo(missingFields(oi.makePlaceholder, oi.modelPlaceholder), oi.makePlaceholder)
    type(oi.makePlaceholder, 'VW')
    jumpsTo(oi.reason.model, oi.modelPlaceholder)
    type(oi.modelPlaceholder, 'Golf')
    type(oi.yearPlaceholder, '1700')
    jumpsTo(oi.reason.year, oi.yearPlaceholder)
    type(oi.yearPlaceholder, '')
    type(oi.firstName, 'Pilot')
    fireEvent.click(within(screen.getByTestId('disabled-reason')).getByRole('button'))
    expect(screen.getByLabelText(oi.lastName)).toHaveFocus()
  })

  it('names the only missing vehicle field alone (AUT-4044)', async () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.mouseDown(screen.getByRole('tab', { name: oi.tabNewVehicle }), { button: 0 })
    fireEvent.change(await screen.findByLabelText(oi.platePlaceholder), { target: { value: 'W-1' } })
    fireEvent.change(screen.getByLabelText(oi.modelPlaceholder), { target: { value: 'Golf' } })

    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(oi.reason.make)
  })

  it.each(['escape', 'cancel', 'close'] as const)('stays open on %s while the order is being created (AUT-4044)', async (how) => {
    let finish: (order: { id: string }) => void = () => undefined
    const createOrder = vi.fn(() => new Promise<{ id: string }>((resolve) => { finish = resolve }))
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    const onOpenChange = vi.fn()
    render(<WorkshopOrderIntakeDialog open onOpenChange={onOpenChange} />)
    fireEvent.click(await screen.findByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    await waitFor(() => expect(createOrder).toHaveBeenCalled())

    CLOSE_PATHS[how]()

    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await act(async () => finish({ id: 'order-1' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(mockNavigate).toHaveBeenCalledWith('/workshop/orders/order-1')
  })

  it('labels the company fields and jumps to the missing company name (AUT-3932)', async () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.mouseDown(screen.getByRole('tab', { name: oi.tabNewVehicle }), { button: 0 })
    fireEvent.click(await screen.findByRole('button', { name: oi.createNew }))
    fireEvent.click(screen.getByRole('button', { name: oi.typeCompany }))
    for (const [label, value] of [[oi.platePlaceholder, 'W-1'], [oi.makePlaceholder, 'VW'], [oi.modelPlaceholder, 'Golf']]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
    }

    for (const label of [oi.companyName, oi.vatId, oi.firstName, oi.lastName]) {
      expect(screen.getByText(label, { selector: 'label' })).toBeVisible()
    }
    fireEvent.click(within(screen.getByTestId('disabled-reason')).getByRole('button'))
    expect(screen.getByLabelText(oi.companyName)).toHaveFocus()
  })

  it('labels the customer search of the Schnellanlage (AUT-3932)', async () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.mouseDown(screen.getByRole('tab', { name: oi.tabNewVehicle }), { button: 0 })
    expect(await screen.findByLabelText(oi.searchCustomersLabel)).toBeVisible()
  })

  it('asks for first and last name of a new private customer and names the missing field', async () => {
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    fireEvent.mouseDown(screen.getByRole('tab', { name: oi.tabNewVehicle }), { button: 0 })
    fireEvent.change(await screen.findByLabelText(oi.vinPlaceholder), { target: { value: 'WVWZZZ1KZ6W000001' } })
    fireEvent.change(screen.getByLabelText(oi.makePlaceholder), { target: { value: 'VW' } })
    fireEvent.change(screen.getByLabelText(oi.modelPlaceholder), { target: { value: 'Golf' } })
    fireEvent.change(screen.getByLabelText(oi.yearPlaceholder), { target: { value: '2018' } })
    fireEvent.click(screen.getByRole('button', { name: oi.createNew }))
    fillIntakeValues()
    fireEvent.change(screen.getByLabelText(oi.firstName), { target: { value: 'Pilot' } })

    expect(screen.getByLabelText(oi.firstName)).toHaveAttribute('aria-required', 'true')
    expect(screen.getByLabelText(oi.lastName)).toHaveAttribute('aria-required', 'true')
    expect(screen.getByRole('button', { name: oi.createOrder })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(/Nachname/)

    fillNewCustomer({ firstName: 'Pilot', lastName: 'Customer' })
    expect(screen.getByRole('button', { name: oi.createOrder })).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })

  async function openNewCompany() {
    fireEvent.mouseDown(screen.getByRole('tab', { name: oi.tabNewVehicle }), { button: 0 })
    fireEvent.change(await screen.findByLabelText(oi.platePlaceholder), { target: { value: 'W-1' } })
    fireEvent.change(screen.getByLabelText(oi.makePlaceholder), { target: { value: 'VW' } })
    fireEvent.change(screen.getByLabelText(oi.modelPlaceholder), { target: { value: 'Golf' } })
    fireEvent.click(screen.getByRole('button', { name: oi.createNew }))
    fireEvent.click(screen.getByRole('button', { name: oi.typeCompany }))
    fireEvent.change(screen.getByLabelText(oi.street), { target: { value: 'Werkstraße 1' } })
    fireEvent.change(screen.getByLabelText(oi.zip), { target: { value: '1010' } })
    fireEvent.change(screen.getByLabelText(oi.city), { target: { value: 'Wien' } })
    fillIntakeValues()
  }

  it('registers a new company with its name, UID and optional contact person (AUT-3925)', async () => {
    const register = vi.fn().mockResolvedValue({ id: 'vehicle-2', customer: { id: 'customer-9' } })
    const createOrder = vi.fn().mockResolvedValue({ id: 'order-1' })
    vi.mocked(workshopApi.useRegisterIntake).mockReturnValue({ mutateAsync: register, isPending: false } as never)
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    await openNewCompany()

    expect(screen.getByRole('button', { name: oi.typeCompany })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText(oi.companyName)).toHaveAttribute('aria-required', 'true')
    expect(screen.getByLabelText(oi.firstName)).not.toHaveAttribute('aria-required')
    expect(screen.getByRole('button', { name: oi.createOrder })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deCustomers.dialog.companyName)

    fireEvent.change(screen.getByLabelText(oi.companyName), { target: { value: ' Muster Bau GmbH ' } })
    fireEvent.change(screen.getByLabelText(oi.vatId), { target: { value: 'ATU12345678' } })
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    await waitFor(() => expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ customerId: 'customer-9' })))
    const [payload] = register.mock.calls[0]
    expect(payload).toMatchObject({ customerType: 'COMPANY', companyName: 'Muster Bau GmbH', vatId: 'ATU12345678' })
    expect(payload).not.toHaveProperty('firstName')
    expect(payload).not.toHaveProperty('lastName')
  })

  it('names the existing company for the same UID or name and creates no order (AUT-3925)', async () => {
    const register = vi.fn().mockRejectedValue(
      createHttpError('x', 409, { code: 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH', candidateCustomerId: 'c-firm', candidateName: 'Muster Bau GmbH' }),
    )
    const createOrder = vi.fn()
    vi.mocked(workshopApi.useRegisterIntake).mockReturnValue({ mutateAsync: register, isPending: false } as never)
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    await openNewCompany()
    fireEvent.change(screen.getByLabelText(oi.companyName), { target: { value: 'Muster Bau GmbH' } })
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    const match = await screen.findByTestId('customer-match')
    expect(match).toHaveTextContent('Muster Bau GmbH')
    expect(within(match).getByRole('button', { name: deWorkshop.quickRegister.match.useExisting })).toBeEnabled()
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('names the missing customer under the button and offers "Kunde zuordnen" for a vehicle without owner (AUT-2480)', async () => {
    const search = vi.mocked(workshopApi.useWorkshopSearch) as unknown as ReturnType<typeof vi.fn>
    const data = (search as unknown as () => { data: { data: { vehicles: Array<Record<string, unknown>> } } })().data
    search.mockReturnValue({
      data: { ...data, data: { ...data.data, vehicles: [{ ...data.data.vehicles[0], customer: null }] } },
      isLoading: false,
    })
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: /Golf VII/ }))
    const create = screen.getByRole('button', { name: 'Auftrag anlegen' })
    expect(create).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(oi.reason.noCustomer)
    expect(screen.queryByText(oi.reason.vehicle)).toBeNull()
    expect(screen.getByTestId('intake-assign-owner')).toHaveTextContent(deWorkshop.intakeDashboard.assignOwner)
    expect(screen.getAllByText(oi.noCustomer).length).toBeGreaterThan(0)
  })

  it('prefills the existing vehicle and requests a §57a task', async () => {
    const createOrder = vi.fn().mockResolvedValue({ id: 'order-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({
      mutateAsync: createOrder,
      isPending: false,
    } as never)

    render(
      <WorkshopOrderIntakeDialog
        open
        onOpenChange={vi.fn()}
        initialVehicleId='vehicle-1'
        pickerlMode
      />,
    )

    fireEvent.click(await screen.findByRole('button', { name: '§57a-Auftrag anlegen' }))

    await waitFor(() => {
      expect(createOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          vehicleId: 'vehicle-1',
          customerId: 'customer-1',
          createPickerlTask: true,
        }),
      )
    })
    // AUT-1815: no km/fuel fields, nothing invented in the payload.
    expect(document.getElementById('order-intake-odometer')).toBeNull()
    expect(document.getElementById('order-intake-fuel')).toBeNull()
    const sent = createOrder.mock.calls[0][0] as Record<string, unknown>
    expect(sent).not.toHaveProperty('odometer')
    expect(sent).not.toHaveProperty('fuelLevel')
    // AUT-1793: the checked campaigns and recalls become tasks of the order that was just created.
    await waitFor(() => expect(attachNoticeTasks).toHaveBeenCalledWith('order-1'))
  })

  it('links to the existing order when the vehicle already has an open one', async () => {
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({
      mutateAsync: vi.fn().mockRejectedValue(
        Object.assign(new Error('Vehicle already has active order WO-2026-0007'), {
          status: 409,
          data: {
            message: 'Vehicle already has active order WO-2026-0007',
            code: 'VEHICLE_HAS_ACTIVE_ORDER',
            orderId: 'order-live',
            orderNumber: 'WO-2026-0007',
          },
        }),
      ),
      isPending: false,
    } as never)

    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    expect(
      await screen.findByText(
        oi.activeOrderConflict.replace('{{orderNumber}}', 'WO-2026-0007'),
      ),
    ).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: openWo20260007 }))
    expect(mockNavigate).toHaveBeenCalledWith('/workshop/orders/order-live')
  })

  it('creates a second order only after the warning is confirmed, naming the open order (AUT-4395)', async () => {
    const refusal = (orderId: string, orderNumber: string) =>
      Object.assign(new Error(`Vehicle already has active order ${orderNumber}`), {
        status: 409,
        data: { code: 'VEHICLE_HAS_ACTIVE_ORDER', orderId, orderNumber },
      })
    const mutateAsync = vi.fn()
      .mockRejectedValueOnce(refusal('order-live', 'WO-2026-0007'))
      .mockRejectedValueOnce(refusal('order-other', 'WO-2026-0008'))
      .mockResolvedValue({ id: 'order-new' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync, isPending: false } as never)

    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    expect(await screen.findByText(oi.activeOrderConflict.replace('{{orderNumber}}', 'WO-2026-0007'))).toBeInTheDocument()
    expect(mutateAsync.mock.calls[0][0]).not.toHaveProperty('confirmedOpenOrderIds')

    fireEvent.click(screen.getByRole('button', { name: oi.createSecondOrder }))
    // Another open order gets its own warning; the first confirmation stays.
    expect(await screen.findByText(oi.activeOrderConflict.replace('{{orderNumber}}', 'WO-2026-0008'))).toBeInTheDocument()
    expect(mutateAsync.mock.calls[1][0]).toMatchObject({ confirmedOpenOrderIds: ['order-live'] })

    fireEvent.click(screen.getByRole('button', { name: oi.createSecondOrder }))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/workshop/orders/order-new'))
    expect(mutateAsync.mock.calls[2][0]).toMatchObject({ confirmedOpenOrderIds: ['order-live', 'order-other'] })
  })

  it('keeps the list-mode dialog open and shows the live order when the create hits a 409', async () => {
    const onOpenChange = vi.fn()
    const mutateAsync = vi.fn().mockRejectedValue(
      Object.assign(new Error('Vehicle already has active order WO-2026-0007'), {
        status: 409,
        data: { code: 'VEHICLE_HAS_ACTIVE_ORDER', orderId: 'order-live', orderNumber: 'WO-2026-0007' },
      }),
    )
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync, isPending: false } as never)

    render(<WorkshopOrderIntakeDialog open onOpenChange={onOpenChange} listCreateMode />)

    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    expect(await screen.findByTestId('intake-conflict')).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(mutateAsync).toHaveBeenCalledTimes(1)
  })

  it('shows the fuel level reason at the field, focuses it and keeps the inputs after a 400', async () => {
    const onOpenChange = vi.fn()
    const mutateAsync = vi.fn().mockRejectedValue(
      Object.assign(new Error('bad'), { status: 400, data: { message: ['fuelLevel must be an integer number'] } }),
    )
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync, isPending: false } as never)

    render(<WorkshopOrderIntakeDialog open onOpenChange={onOpenChange} listCreateMode />)

    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.change(document.getElementById('order-intake-fuel') as HTMLInputElement, { target: { value: '50' } })
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    expect(await screen.findByText(oi.errors.fuelLevel)).toBeInTheDocument()
    const fuel = document.getElementById('order-intake-fuel') as HTMLInputElement
    expect(fuel.value).toBe('50')
    await waitFor(() => expect(document.activeElement).toBe(fuel))
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(screen.queryByRole('button', { name: oi.retryCreate })).not.toBeInTheDocument()
    expect(mutateAsync).toHaveBeenCalledTimes(1)
  })

  it.each([409, 422])('offers no retry after a %s and keeps the dialog open', async (status) => {
    const mutateAsync = vi.fn().mockRejectedValue(Object.assign(new Error('refused'), { status, data: {} }))
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync, isPending: false } as never)

    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} listCreateMode />)

    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    expect(await screen.findByTestId('intake-create-error')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: oi.retryCreate })).not.toBeInTheDocument()
    expect(mutateAsync).toHaveBeenCalledTimes(1)
  })

  it('offers a retry in the dialog after a 5xx and sends the create again only on click', async () => {
    const mutateAsync = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('down'), { status: 503, data: {} }))
      .mockResolvedValueOnce({ id: 'order-new', order_number: 'WO-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync, isPending: false } as never)
    const onOrderCreated = vi.fn()
    const onOpenChange = vi.fn()

    render(<WorkshopOrderIntakeDialog open onOpenChange={onOpenChange} listCreateMode onOrderCreated={onOrderCreated} />)

    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    fireEvent.click(await screen.findByRole('button', { name: oi.retryCreate }))
    await waitFor(() => expect(onOrderCreated).toHaveBeenCalledWith('order-new'))
    expect(mutateAsync).toHaveBeenCalledTimes(2)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('says why the create button is locked while the server has not answered', () => {
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: true } as never)

    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} listCreateMode />)

    expect(screen.getByRole('button', { name: oi.createOrder })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(oi.reason.creating)
  })

  // Regression: a failing vehicle registration on the new-vehicle tab rejected unhandled, with no toast.
  it('toasts the error and stays open when registering a new vehicle fails', async () => {
    const register = vi.fn().mockRejectedValue(new Error('register down'))
    const createOrder = vi.fn()
    const onOpenChange = vi.fn()
    vi.mocked(workshopApi.useRegisterIntake).mockReturnValue({ mutateAsync: register, isPending: false } as never)
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)

    render(<WorkshopOrderIntakeDialog open onOpenChange={onOpenChange} />)

    fireEvent.mouseDown(screen.getByRole('tab', { name: oi.tabNewVehicle }), { button: 0 })
    fireEvent.change(await screen.findByLabelText(oi.vinPlaceholder), { target: { value: 'WVWZZZ1KZ6W000001' } })
    fireEvent.change(screen.getByLabelText(oi.platePlaceholder), { target: { value: 'W-1' } })
    fireEvent.change(screen.getByLabelText(oi.makePlaceholder), { target: { value: 'VW' } })
    fireEvent.change(screen.getByLabelText(oi.modelPlaceholder), { target: { value: 'Golf' } })
    fireEvent.change(screen.getByLabelText(oi.yearPlaceholder), { target: { value: '2018' } })
    fireEvent.click(screen.getByRole('button', { name: oi.createNew }))
    fillNewCustomer({ firstName: 'Pilot', lastName: 'Customer' })
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(oi.toastCreateFailed))
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(register).toHaveBeenCalledTimes(1)
    expect(createOrder).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('continues with the vehicle behind a known VIN once and does not preselect it on reopen', async () => {
    const golf = vi.mocked(vehiclesApi.useVehicle)('vehicle-1').data
    vi.mocked(vehiclesApi.useVehicle).mockImplementation(
      (id: string) => ({ data: id === 'vehicle-1' ? golf : undefined }) as never,
    )
    const register = vi.fn().mockRejectedValue(
      createHttpError('x', 409, { code: 'VEHICLE_ALREADY_EXISTS', vehicleId: 'vehicle-1', plate: 'W-12345AB', make: 'VW', model: 'Golf VII' }),
    )
    vi.mocked(workshopApi.useRegisterIntake).mockReturnValue({ mutateAsync: register, isPending: false } as never)
    const { rerender } = render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    fireEvent.mouseDown(screen.getByRole('tab', { name: oi.tabNewVehicle }), { button: 0 })
    fireEvent.change(await screen.findByLabelText(oi.vinPlaceholder), { target: { value: 'VWZZZ12345678901' } })
    fireEvent.change(screen.getByLabelText(oi.platePlaceholder), { target: { value: 'W-1' } })
    fireEvent.change(screen.getByLabelText(oi.makePlaceholder), { target: { value: 'VW' } })
    fireEvent.change(screen.getByLabelText(oi.modelPlaceholder), { target: { value: 'Golf' } })
    fireEvent.change(screen.getByLabelText(oi.yearPlaceholder), { target: { value: '2018' } })
    fireEvent.click(screen.getByRole('button', { name: oi.createNew }))
    fillNewCustomer({ firstName: 'Pilot', lastName: 'Customer' })
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    await waitFor(() => expect(screen.getByLabelText(oi.searchLabel)).toHaveValue('W-12345AB'))

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    discardInput()
    rerender(<WorkshopOrderIntakeDialog open={false} onOpenChange={vi.fn()} />)
    rerender(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    expect(await screen.findByLabelText(oi.searchLabel)).toHaveValue('')
  })

  it('shows the reference id when order creation fails with a server error', async () => {
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({
      mutateAsync: vi.fn().mockRejectedValue(
        Object.assign(new Error('Something went wrong (ref: req-5xx-1)'), {
          status: 500,
          data: {
            message: 'Something went wrong (ref: req-5xx-1)',
            requestId: 'req-5xx-1',
            eventId: 'evt-5xx-1',
          },
        }),
      ),
      isPending: false,
    } as never)

    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    expect(await screen.findByTestId('intake-create-error')).toHaveTextContent(
      'Ein unerwarteter Fehler ist aufgetreten. Bitte versuchen Sie es erneut. (ref: req-5xx-1)',
    )
  })

  it('hides the existing-order alert once a different vehicle is selected', async () => {
    vi.mocked(workshopApi.useWorkshopSearch).mockReturnValue({
      data: {
        data: {
          vehicles: [
            {
              id: 'vehicle-2',
              tenant_id: 'tenant-1',
              make: 'Audi',
              model: 'A4',
              year: 2019,
              vin: 'WAUZZZ8K9KA000001',
              plate: 'W-67890CD',
              customer: {
                id: 'customer-1',
                first_name: 'Max',
                last_name: 'Mustermann',
                type: 'PRIVATE',
                address_street: 'Hauptstraße 1',
                address_zip: '1010',
                address_city: 'Wien',
                address_country: 'AT',
              },
            },
          ],
          customers: [],
        },
      },
      isLoading: false,
    } as never)
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({
      mutateAsync: vi.fn().mockRejectedValue(
        Object.assign(new Error('Vehicle already has active order WO-2026-0007'), {
          status: 409,
          data: {
            message: 'Vehicle already has active order WO-2026-0007',
            code: 'VEHICLE_HAS_ACTIVE_ORDER',
            orderId: 'order-live',
            orderNumber: 'WO-2026-0007',
          },
        }),
      ),
      isPending: false,
    } as never)

    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    expect(await screen.findByRole('button', { name: openWo20260007 })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /2019 Audi A4/i }))

    expect(screen.queryByRole('button', { name: openWo20260007 })).not.toBeInTheDocument()
  })

  it('links to the existing order when a registered vehicle already has one', async () => {
    vi.mocked(workshopApi.useWorkshopSearch).mockReturnValue({
      data: {
        data: {
          vehicles: [],
          customers: [
            {
              id: 'customer-1',
              first_name: 'Max',
              last_name: 'Mustermann',
              email: null,
              phone: null,
              type: 'PRIVATE',
              address_street: 'Hauptstraße 1',
              address_zip: '1010',
              address_city: 'Wien',
              address_country: 'AT',
            },
          ],
        },
      },
      isLoading: false,
    } as never)
    vi.mocked(workshopApi.useRegisterIntake).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ id: 'vehicle-9', customer: { id: 'customer-1' } }),
      isPending: false,
    } as never)
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({
      mutateAsync: vi.fn().mockRejectedValue(
        Object.assign(new Error('Vehicle already has active order WO-2026-0007'), {
          status: 409,
          data: {
            message: 'Vehicle already has active order WO-2026-0007',
            code: 'VEHICLE_HAS_ACTIVE_ORDER',
            orderId: 'order-live',
            orderNumber: 'WO-2026-0007',
          },
        }),
      ),
      isPending: false,
    } as never)

    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    fireEvent.mouseDown(screen.getByRole('tab', { name: oi.tabNewVehicle }), { button: 0 })
    fireEvent.change(screen.getByLabelText(oi.vinPlaceholder), { target: { value: 'WVWZZZ1KZ9W000001' } })
    fireEvent.change(screen.getByLabelText(oi.platePlaceholder), { target: { value: 'W-1' } })
    fireEvent.change(screen.getByLabelText(oi.makePlaceholder), { target: { value: 'Volkswagen' } })
    fireEvent.change(screen.getByLabelText(oi.modelPlaceholder), { target: { value: 'Golf VII' } })
    fireEvent.change(screen.getByLabelText(oi.yearPlaceholder), { target: { value: '2018' } })
    fireEvent.click(screen.getByRole('button', { name: /Max Mustermann/i }))
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    fireEvent.click(await screen.findByRole('button', { name: openWo20260007 }))
    expect(mockNavigate).toHaveBeenCalledWith('/workshop/orders/order-live')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('hides the new-vehicle alert once the form changes', async () => {
    vi.mocked(workshopApi.useWorkshopSearch).mockReturnValue({
      data: {
        data: {
          vehicles: [],
          customers: [
            {
              id: 'customer-1',
              first_name: 'Max',
              last_name: 'Mustermann',
              email: null,
              phone: null,
              type: 'PRIVATE',
              address_street: 'Hauptstraße 1',
              address_zip: '1010',
              address_city: 'Wien',
              address_country: 'AT',
            },
          ],
        },
      },
      isLoading: false,
    } as never)
    vi.mocked(workshopApi.useRegisterIntake).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ id: 'vehicle-9', customer: { id: 'customer-1' } }),
      isPending: false,
    } as never)
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({
      mutateAsync: vi.fn().mockRejectedValue(
        Object.assign(new Error('Vehicle already has active order WO-2026-0007'), {
          status: 409,
          data: {
            message: 'Vehicle already has active order WO-2026-0007',
            code: 'VEHICLE_HAS_ACTIVE_ORDER',
            orderId: 'order-live',
            orderNumber: 'WO-2026-0007',
          },
        }),
      ),
      isPending: false,
    } as never)

    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    fireEvent.mouseDown(screen.getByRole('tab', { name: oi.tabNewVehicle }), { button: 0 })
    fireEvent.change(screen.getByLabelText(oi.vinPlaceholder), { target: { value: 'WVWZZZ1KZ9W000001' } })
    fireEvent.change(screen.getByLabelText(oi.platePlaceholder), { target: { value: 'W-1' } })
    fireEvent.change(screen.getByLabelText(oi.makePlaceholder), { target: { value: 'Volkswagen' } })
    fireEvent.change(screen.getByLabelText(oi.modelPlaceholder), { target: { value: 'Golf VII' } })
    fireEvent.change(screen.getByLabelText(oi.yearPlaceholder), { target: { value: '2018' } })
    fireEvent.click(screen.getByRole('button', { name: /Max Mustermann/i }))
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    expect(await screen.findByRole('button', { name: openWo20260007 })).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(oi.vinPlaceholder), { target: { value: 'WVWZZZ1KZ9W000002' } })

    expect(screen.queryByRole('button', { name: openWo20260007 })).not.toBeInTheDocument()
  })

  it('cannot cancel a running create, and shows its refusal in the open dialog (AUT-4044)', async () => {
    let rejectOrder: (reason: unknown) => void = () => undefined
    const pendingOrder = new Promise((_resolve, reject) => {
      rejectOrder = reject
    })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({
      mutateAsync: vi.fn().mockReturnValue(pendingOrder),
      isPending: false,
    } as never)

    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)

    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    fireEvent.click(screen.getByRole('button', { name: oi.cancel }))
    CLOSE_PATHS.escape()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    rejectOrder(
      Object.assign(new Error('Vehicle already has active order WO-2026-0007'), {
        status: 409,
        data: {
          message: 'Vehicle already has active order WO-2026-0007',
          code: 'VEHICLE_HAS_ACTIVE_ORDER',
          orderId: 'order-live',
          orderNumber: 'WO-2026-0007',
        },
      }),
    )
    await act(() => new Promise((done) => setTimeout(done, 30)))

    expect(screen.getByRole('button', { name: openWo20260007 })).toBeInTheDocument()
  })

  describe('scheduled appointment (AUT-1955)', () => {
    const DAY_MS = 24 * 60 * 60 * 1000
    const create = () => {
      const mutateAsync = vi.fn().mockResolvedValue({ id: 'wo-1', order_number: 'WO-2026-0001' })
      vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync, isPending: false } as never)
      return mutateAsync
    }
    const pickVehicle = () => {
      render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
      fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
      fillIntakeValues()
    }

    it('titles the dialog "Fahrzeug annehmen" once an appointment is taken over (AUT-2626)', async () => {
      mockScheduledOrders([scheduledOrder(2 * DAY_MS)])
      pickVehicle()
      expect(screen.getByRole('heading', { name: oi.title })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('radio', { name: oi.scheduled.take }))
      expect(await screen.findByRole('heading', { name: oi.titleTakeScheduled })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('radio', { name: oi.scheduled.separate }))
      expect(screen.getByRole('heading', { name: oi.title })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: oi.createOrder })).toBeInTheDocument()
    })

    it('opened from an appointment of another day takes that very order without a further choice (AUT-2626)', async () => {
      mockScheduledOrders([scheduledOrder(2 * DAY_MS)])
      const mutateAsync = create()
      render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} scheduledOrderId="wo-1" />)
      fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
      fillIntakeValues()
      expect(await screen.findByRole('heading', { name: oi.titleTakeScheduled })).toBeInTheDocument()
      expect(screen.getByRole('radio', { name: oi.scheduled.take })).toBeChecked()
      expect(screen.queryByRole('button', { name: oi.createOrder })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: oi.takeOrder }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
      expect(mutateAsync.mock.calls[0][0]).toMatchObject({ scheduledOrderId: 'wo-1' })
    })

    it('blocks the create for an appointment of another day until a choice is made', async () => {
      mockScheduledOrders([scheduledOrder(2 * DAY_MS)])
      const mutateAsync = create()
      pickVehicle()
      fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
      expect(await screen.findByText(oi.scheduled.required)).toBeInTheDocument()
      expect(mutateAsync).not.toHaveBeenCalled()
      expect(screen.getByRole('radio', { name: oi.scheduled.take })).not.toBeChecked()
    })

    it('sends scheduledOrderId and names the accepted order in the toast', async () => {
      mockScheduledOrders([scheduledOrder(2 * DAY_MS)])
      const mutateAsync = create()
      pickVehicle()
      fireEvent.click(screen.getByRole('radio', { name: oi.scheduled.take }))
      fireEvent.click(screen.getByRole('button', { name: oi.takeOrder }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
      expect(mutateAsync.mock.calls[0][0]).toMatchObject({ scheduledOrderId: 'wo-1' })
      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(oi.toastOrderTaken.replace('{{orderNumber}}', 'WO-2026-0001')),
      )
    })

    it('WHEN an appointment is accepted THEN the toast takes it back with one click (AUT-3915)', async () => {
      mockScheduledOrders([scheduledOrder(2 * DAY_MS)])
      const mutateAsync = create().mockResolvedValue({ id: 'wo-1', order_number: 'WO-2026-0001', intakeUndoOffered: true })
      undoIntake.mockResolvedValue(undefined)
      pickVehicle()
      fireEvent.click(screen.getByRole('radio', { name: oi.scheduled.take }))
      fireEvent.click(screen.getByRole('button', { name: oi.takeOrder }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ action: expect.anything() })))
      const options = vi.mocked(toast.success).mock.calls[0]?.[1] as { action: { label: string; onClick: () => void } }
      options.action.onClick()
      await waitFor(() => expect(undoIntake).toHaveBeenCalledWith({ orderId: 'wo-1', slot: undefined }))
    })

    it('WHEN the take-over is refused for an open order THEN only the link is offered, no second order (AUT-4395)', async () => {
      mockScheduledOrders([scheduledOrder(2 * DAY_MS)])
      const mutateAsync = create().mockRejectedValue(
        Object.assign(new Error('Vehicle already has active order WO-2026-0001'), {
          status: 409,
          data: { code: 'VEHICLE_HAS_ACTIVE_ORDER', orderId: 'wo-1', orderNumber: 'WO-2026-0001' },
        }),
      )
      pickVehicle()
      fireEvent.click(screen.getByRole('radio', { name: oi.scheduled.take }))
      fireEvent.click(screen.getByRole('button', { name: oi.takeOrder }))

      const alert = await screen.findByTestId('intake-conflict')
      expect(within(alert).getByRole('button', { name: oi.openOrderNumber.replace('{{orderNumber}}', 'WO-2026-0001') })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: oi.createSecondOrder })).not.toBeInTheDocument()
      expect(mutateAsync).toHaveBeenCalledTimes(1)
    })

    it('sends createSeparate for a new order', async () => {
      mockScheduledOrders([scheduledOrder(2 * DAY_MS)])
      const mutateAsync = create()
      pickVehicle()
      fireEvent.click(screen.getByRole('radio', { name: oi.scheduled.separate }))
      fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
      const payload = mutateAsync.mock.calls[0][0] as Record<string, unknown>
      expect(payload.createSeparate).toBe(true)
      expect(payload).not.toHaveProperty('scheduledOrderId')
    })

    it('asks for the choice in the §57a intake too and sends it with the Pickerl task', async () => {
      mockScheduledOrders([scheduledOrder(2 * DAY_MS)])
      const mutateAsync = create()
      render(<WorkshopOrderIntakeDialog open pickerlMode onOpenChange={vi.fn()} />)
      fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
      fireEvent.click(screen.getByRole('button', { name: oi.createPickerl }))
      expect(await screen.findByText(oi.scheduled.required)).toBeInTheDocument()
      expect(mutateAsync).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('radio', { name: oi.scheduled.separate }))
      fireEvent.click(screen.getByRole('button', { name: oi.createPickerl }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
      expect(mutateAsync.mock.calls[0][0]).toMatchObject({ createPickerlTask: true, createSeparate: true })
    })

    it('ignores an appointment that belongs to another vehicle', () => {
      mockScheduledOrders([{ ...scheduledOrder(2 * DAY_MS), vehicle_id: 'vehicle-other' }])
      create()
      pickVehicle()
      expect(screen.queryByRole('radio', { name: oi.scheduled.take })).not.toBeInTheDocument()
    })

    it('pre-selects the appointment of today', () => {
      mockScheduledOrders([scheduledOrder(0)])
      create()
      pickVehicle()
      expect(screen.getByRole('radio', { name: oi.scheduled.take })).toBeChecked()
    })

    it('shows no choice without an appointment', () => {
      create()
      pickVehicle()
      expect(screen.queryByRole('radio', { name: oi.scheduled.take })).not.toBeInTheDocument()
    })
  })

  describe('complete customer (AUT-2479)', () => {
    afterEach(() => {
      company.countryIso = 'AT'
    })

    function openNewCustomerForm() {
      render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
      fireEvent.mouseDown(screen.getByRole('tab', { name: oi.tabNewVehicle }), { button: 0 })
      fireEvent.change(screen.getByLabelText(oi.vinPlaceholder), { target: { value: 'WVWZZZ1KZ6W000001' } })
      fireEvent.change(screen.getByLabelText(oi.platePlaceholder), { target: { value: 'W-1' } })
      fireEvent.change(screen.getByLabelText(oi.makePlaceholder), { target: { value: 'VW' } })
      fireEvent.change(screen.getByLabelText(oi.modelPlaceholder), { target: { value: 'Golf' } })
      fireEvent.change(screen.getByLabelText(oi.yearPlaceholder), { target: { value: '2018' } })
      fireEvent.click(screen.getByRole('button', { name: oi.createNew }))
      fillIntakeValues()
    }

    it('marks street, zip and city as required and keeps "Auftrag anlegen" disabled with the reason under the button', () => {
      openNewCustomerForm()
      fillNewCustomer({ street: '', zip: '', city: '' })

      for (const label of [oi.firstName, oi.lastName, oi.street, oi.zip, oi.city]) {
        expect(screen.getByLabelText(label)).toHaveAttribute('aria-required', 'true')
      }
      expect(screen.getByRole('button', { name: oi.createOrder })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(`${oi.street}, ${oi.zip}, ${oi.city}`)

      fillNewCustomer()
      expect(screen.getByRole('button', { name: oi.createOrder })).toBeEnabled()
      expect(screen.queryByTestId('disabled-reason')).toBeNull()
    })

    it.each([
      ['first name', { firstName: '' }, 'Vorname'],
      ['last name', { lastName: '' }, 'Nachname'],
    ])('blocks a private quick-intake customer with only one name: missing %s', (_label, blank, field) => {
      openNewCustomerForm()
      fillNewCustomer(blank)

      expect(screen.getByRole('button', { name: oi.createOrder })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(field)
    })

    it.each([
      ['AT', '1010', 'Wien'],
      ['DE', '10115', 'Berlin'],
    ])('asks an existing customer without address for it inline, stores the company country %s and creates the order', async (countryIso, zip, city) => {
      company.countryIso = countryIso
      const { useUpdateCustomer } = await import('@/api/customers')
      const update = vi.fn().mockResolvedValue({})
      vi.mocked(useUpdateCustomer).mockReturnValue({ mutateAsync: update, isPending: false } as never)
      const createOrder = vi.fn().mockResolvedValue({ id: 'order-1', order_number: 'WO-1' })
      vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
      const golf = vi.mocked(vehiclesApi.useVehicle)('vehicle-1').data as object
      const customer = { id: 'customer-1', first_name: 'Max', last_name: 'Mustermann', type: 'PRIVATE', address_street: '', address_zip: '', address_city: '' }
      vi.mocked(vehiclesApi.useVehicle).mockReturnValue({ data: { ...golf, customer } } as never)

      render(<WorkshopOrderIntakeDialog open initialVehicleId="vehicle-1" onOpenChange={vi.fn()} />)
      fillIntakeValues()

      expect(await screen.findByText(oi.completeCustomer.title)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: oi.createOrder })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toBeInTheDocument()

      fireEvent.change(screen.getByLabelText(deCustomers.dialog.street), { target: { value: 'Hauptstraße 1' } })
      fireEvent.change(screen.getByLabelText(deCustomers.dialog.zip), { target: { value: zip } })
      fireEvent.change(screen.getByLabelText(deCustomers.dialog.city), { target: { value: city } })
      fireEvent.click(screen.getByRole('button', { name: oi.completeCustomer.save }))

      await waitFor(() =>
        expect(update).toHaveBeenCalledWith({
          id: 'customer-1',
          data: { address_street: 'Hauptstraße 1', address_zip: zip, address_city: city, address_country: countryIso },
        }),
      )
      await waitFor(() => expect(screen.getByRole('button', { name: oi.createOrder })).toBeEnabled())
      fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
      await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(1))
    })
  })

  describe('appointment texts (AUT-3906)', () => {
    const ISSUE = 'Klappern vorne rechts, Heckscheibenheizung'
    const NOTE = 'Kulanz vom Chef zugesagt'
    const appointment = (texts: { reported_issue?: string; notes?: string } = { reported_issue: ISSUE, notes: NOTE }) => ({
      ...scheduledOrder(0),
      ...texts,
    })
    const issueField = () => screen.getByLabelText<HTMLTextAreaElement>(oi.notesLabel)
    const noteField = () => screen.getByLabelText<HTMLTextAreaElement>(oi.internalNote)
    const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })

    function open(orders: unknown[] = [appointment()], mutateAsync = vi.fn().mockResolvedValue({ id: 'wo-1', order_number: 'WO-2026-0001' })) {
      mockScheduledOrders(orders)
      vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync, isPending: false } as never)
      const view = render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
      fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
      fillIntakeValues()
      return { mutateAsync, rerender: () => view.rerender(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />) }
    }

    async function submit(mutateAsync: ReturnType<typeof vi.fn>, label: string = oi.takeOrder) {
      fireEvent.click(screen.getByRole('button', { name: label }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
      return mutateAsync.mock.calls[0][0] as Record<string, unknown>
    }

    it('WHEN an appointment is taken over THEN both texts stand in the fields and untouched ones are not sent', async () => {
      const { mutateAsync } = open()
      expect(issueField()).toHaveValue(ISSUE)
      expect(noteField()).toHaveValue(NOTE)
      const payload = await submit(mutateAsync)
      expect(payload.reportedIssue).toBeUndefined()
      expect(payload.notes).toBeUndefined()
    })

    it('WHEN text is added THEN old and new are sent together, based on the old text', async () => {
      const { mutateAsync } = open()
      type(issueField(), `${ISSUE}, es klopft`)
      type(noteField(), `${NOTE}\nKunde wartet`)
      expect(await submit(mutateAsync)).toMatchObject({
        reportedIssue: `${ISSUE}, es klopft`,
        expectedReportedIssue: ISSUE,
        notes: `${NOTE}\nKunde wartet`,
        expectedNotes: NOTE,
      })
    })

    it('WHEN switched to a new order THEN the prefill is gone, and back it returns with the addition', () => {
      open()
      type(noteField(), `${NOTE}\nKunde wartet`)
      fireEvent.click(screen.getByRole('radio', { name: oi.scheduled.separate }))
      expect(issueField()).toHaveValue('')
      expect(noteField()).toHaveValue('Kunde wartet')
      fireEvent.click(screen.getByRole('radio', { name: oi.scheduled.take }))
      expect(issueField()).toHaveValue(ISSUE)
      expect(noteField()).toHaveValue(`${NOTE}\nKunde wartet`)
    })

    it('WHEN a new order is created instead THEN no appointment text is sent', async () => {
      const { mutateAsync } = open()
      fireEvent.click(screen.getByRole('radio', { name: oi.scheduled.separate }))
      const payload = await submit(mutateAsync, oi.createOrder)
      expect(payload.reportedIssue).toBeUndefined()
      expect(payload.notes).toBeUndefined()
    })

    it('WHEN a prefilled field is emptied THEN the empty text is sent', async () => {
      const { mutateAsync } = open()
      type(noteField(), '')
      expect(await submit(mutateAsync)).toMatchObject({ notes: '', expectedNotes: NOTE })
    })

    it('WHEN the appointment has no texts THEN the fields stay empty and typed text is sent', async () => {
      const { mutateAsync } = open([appointment({})])
      expect(issueField()).toHaveValue('')
      type(issueField(), 'es klopft')
      expect(await submit(mutateAsync)).toMatchObject({ reportedIssue: 'es klopft', expectedReportedIssue: '' })
    })

    it('WHEN a colleague changed the appointment THEN the refusal reloads it and both texts are kept', async () => {
      const refused = createHttpError('changed', 409, { code: 'SCHEDULED_ORDER_TEXT_CHANGED' })
      const { mutateAsync, rerender } = open([appointment()], vi.fn().mockRejectedValue(refused))
      type(issueField(), `${ISSUE}\nes klopft`)
      await submit(mutateAsync)
      expect(await screen.findByTestId('intake-create-error')).toBeInTheDocument()
      mockScheduledOrders([appointment({ reported_issue: 'Heckscheibe und Wischer', notes: 'Neu: Leihwagen' })])
      rerender()
      expect(issueField()).toHaveValue('Heckscheibe und Wischer\nes klopft')
      expect(noteField()).toHaveValue('Neu: Leihwagen')
    })
  })

  // AUT-4624
  it('names the blocked payer and sends the order again with another payer', async () => {
    const createOrder = vi
      .fn()
      .mockRejectedValueOnce(
        createHttpError('refused', 400, {
          code: 'CUSTOMER_PAYER_BLOCKED_ORDERS',
          params: { name: 'Leasing Beispiel GmbH', blockReason: 'Offene Rechnungen' },
        }),
      )
      .mockResolvedValue({ id: 'o-1' })
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))

    const notice = await screen.findByTestId('payer-block')
    expect(within(notice).getByRole('alert')).toHaveTextContent('Leasing Beispiel GmbH')
    expect(within(notice).getByRole('combobox', { name: deWorkshop.orderParties.otherPayer })).toBeInTheDocument()
    expect(within(notice).getByText(deCustomers.block.overrideOwnerOnly)).toBeInTheDocument()
    // The notice is the only place the refusal shows.
    expect(screen.getAllByRole('alert')).toHaveLength(1)

    fireEvent.click(within(notice).getByRole('combobox'))
    fireEvent.click(await screen.findByText('Zahler Zwei GmbH'))
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    await waitFor(() =>
      expect(createOrder).toHaveBeenLastCalledWith(expect.objectContaining({ billToCustomerId: 'customer-2' })),
    )
  })

  // AUT-3921: the blocked-payer notice keeps its input apart from the rest of the dialog.
  const blockedPayer = createHttpError('refused', 400, {
    code: 'CUSTOMER_PAYER_BLOCKED_ORDERS',
    params: { name: 'Leasing Beispiel GmbH', blockReason: 'Offene Rechnungen' },
  })

  async function refusedPickerlCreate() {
    const createOrder = vi.fn().mockRejectedValue(blockedPayer)
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync: createOrder, isPending: false } as never)
    vi.mocked(vehiclesApi.useVehicle).mockReturnValue({
      data: { id: 'vehicle-1', plate: 'W-12345AB', customer: { id: 'customer-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' } },
    } as never)
    const onOpenChange = vi.fn()
    render(<WorkshopOrderIntakeDialog open pickerlMode initialVehicleId="vehicle-1" onOpenChange={onOpenChange} />)
    fireEvent.click(await screen.findByRole('button', { name: oi.createPickerl }))
    return { notice: await screen.findByTestId('payer-block'), onOpenChange }
  }

  it('asks when another payer was picked after a refused create (AUT-3921)', async () => {
    const { notice, onOpenChange } = await refusedPickerlCreate()

    fireEvent.click(within(notice).getByRole('combobox'))
    fireEvent.click(await screen.findByText('Zahler Zwei GmbH'))
    CLOSE_PATHS.escape()

    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('asks when the owner typed a reason for an exception after a refused create (AUT-3921)', async () => {
    session.role = 'OWNER'
    const { notice, onOpenChange } = await refusedPickerlCreate()

    fireEvent.click(within(notice).getByRole('checkbox'))
    fireEvent.change(within(notice).getByRole('textbox'), { target: { value: 'Barzahlung' } })
    CLOSE_PATHS.escape()

    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe('WorkshopOrderIntakeDialog – due §57a (AUT-3922)', () => {
  const vehicle = {
    id: 'vehicle-1',
    plate: 'W-12345AB',
    year: 2018,
    make: 'Volkswagen',
    model: 'Golf VII',
    customer: {
      id: 'customer-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann',
      address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT',
    },
  }
  // Last month, so the due month is over whatever day the suite runs on.
  const lastMonth = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1)
  const mm = String(lastMonth.getMonth() + 1).padStart(2, '0')
  const dueText = oi.pickerlDue.due.replace('{{month}}', `${mm}/${lastMonth.getFullYear()}`)

  function open(status: string, mutateAsync = vi.fn().mockResolvedValue({ id: 'wo-9', order_number: 'WO-9' })) {
    const withDue = { ...vehicle, pickerl_due: { due_month: `${lastMonth.getFullYear()}-${mm}`, status } }
    vi.mocked(workshopApi.useWorkshopSearch).mockReturnValue({ data: { data: { vehicles: [vehicle], customers: [] } }, isLoading: false } as never)
    vi.mocked(vehiclesApi.useVehicle).mockReturnValue({ data: withDue } as never)
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({ mutateAsync, isPending: false } as never)
    render(<WorkshopOrderIntakeDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /2018 Volkswagen Golf VII/i }))
    return mutateAsync
  }

  async function create(mutateAsync: ReturnType<typeof vi.fn>) {
    fillIntakeValues()
    fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    return mutateAsync.mock.calls[0][0] as Record<string, unknown>
  }

  beforeEach(() => {
    vi.clearAllMocks()
    company.pickerl = true
    vi.mocked(workshopApi.usePayerProposal).mockReturnValue({ data: undefined, isError: false } as never)
    vi.mocked(vehiclesApi.useSetVehiclePayer).mockReturnValue({ mutateAsync: vi.fn() } as never)
    vi.mocked(workshopApi.useRegistrationIntakeOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    vi.mocked(workshopApi.useRegisterIntake).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    vi.mocked(workshopApi.useLastKnownOdometer).mockReturnValue({ data: undefined } as never)
    mockScheduledOrders([])
  })

  afterEach(() => {
    company.pickerl = false
    cleanup()
  })

  it('names the due month and sends the §57a task with km and fuel once ticked', async () => {
    const mutateAsync = open('OVERDUE')
    expect(screen.getByText(dueText)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: oi.pickerlDue.addTask }))

    expect(await create(mutateAsync)).toMatchObject({ createPickerlTask: true, pickerlWithIntake: true, odometer: 12000, fuelLevel: 50 })
  })

  it('sends no §57a task while the box stays empty', async () => {
    const payload = await create(open('OVERDUE'))

    expect(payload).not.toHaveProperty('createPickerlTask')
    expect(payload).not.toHaveProperty('pickerlWithIntake')
  })

  it('says so when the vehicle already had the §57a in an open order', async () => {
    const mutateAsync = open('OVERDUE', vi.fn().mockResolvedValue({ id: 'wo-9', order_number: 'WO-9', tasks: [] }))
    fireEvent.click(screen.getByRole('checkbox', { name: oi.pickerlDue.addTask }))
    await create(mutateAsync)

    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(oi.pickerlDue.alreadyOpen))
  })

  it('does not show an unknown due date as due', () => {
    open('UNKNOWN')

    expect(screen.queryByTestId('intake-pickerl-due')).not.toBeInTheDocument()
  })
})
