import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as workshopApi from '@/api/workshop'
import * as vehiclesApi from '@/api/vehicles'
import { WorkshopOrderIntakeDialog } from './WorkshopOrderIntakeDialog'
import { deWorkshop } from '@/test/de-workshop'

const oi = deWorkshop.orderIntake
const ss = deWorkshop.startService

const mockNavigate = vi.fn()
const createRegistrationOrder = vi.fn()

vi.mock('@/components/customers/OverdueInvoicesHint', () => ({
  IntakePaymentHint: ({ customer }: { customer: { id: string } | null }) => (customer ? <span data-testid="payment-hint">{customer.id}</span> : null),
}))
vi.mock('@/api/workshop')
vi.mock('@/api/workshop-intake-undo', () => ({ useUndoIntake: () => ({ mutateAsync: vi.fn(), isPending: false }) }))
vi.mock('@/api/vehicles')
// AUT-3911: "Wer zahlt?" is covered in IntakeWhoPays.test.tsx; off here.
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
// Stable result objects: the dialog has effects on the query data.
const customer = vi.hoisted(() => ({
  current: {
    data: {
      id: 'cus-doc', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster', phone: '+43 660 1111111',
      address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT',
    } as Record<string, unknown>,
  },
}))
const updateCustomer = vi.hoisted(() => vi.fn().mockResolvedValue({}))
vi.mock('@/api/customers', () => ({
  useCustomer: (id: string) => (id ? customer.current : { data: undefined }),
  useUpdateCustomer: () => ({ mutateAsync: updateCustomer, isPending: false }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { activeRole: 'SERVICE_ADVISOR', effectiveCapabilities: { pickerl57a: true } } }),
}))

// What the text recognition returned, already confirmed by the advisor.
const appliedIntake = {
  id: 'intake-1',
  state: 'APPLIED',
  appliedCustomerId: 'cus-doc',
  appliedVehicleId: 'veh-doc',
  appliedWorkshopOrderId: null,
  evidence: {
    documentKind: 'AT_ZULASSUNGSSCHEIN',
    warnings: [],
    fields: { holder: { raw: null, normalized: { firstName: 'Max', lastName: 'Muster' }, uncertainty: 0.1 } },
  },
  matchSnapshot: { cases: [], customers: [], vehicles: [] },
}
const vehicleResult = { data: { id: 'veh-doc', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'W-3910' } }
const noVehicle = { data: undefined }

function byId(id: string) {
  return document.getElementById(id) as HTMLInputElement
}

function type(id: string, value: string) {
  fireEvent.change(byId(id), { target: { value } })
}

function openRegistrationTab() {
  render(<WorkshopOrderIntakeDialog open onOpenChange={() => undefined} />)
  const tab = screen.getByRole('tab', { name: oi.tabRegistration })
  fireEvent.mouseDown(tab, { button: 0 })
  fireEvent.click(tab)
}

const createButton = () => screen.getByRole('button', { name: oi.createOrder })

describe('WorkshopOrderIntakeDialog – Zulassungsschein (AUT-3910)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(workshopApi.useVehicleOpenOrders).mockReturnValue({ data: { orders: [] }, isError: false } as never)
    vi.mocked(workshopApi.usePayerProposal).mockReturnValue({ data: undefined, isError: false } as never)
    vi.mocked(vehiclesApi.useSetVehiclePayer).mockReturnValue({ mutateAsync: vi.fn() } as never)
    createRegistrationOrder.mockResolvedValue({ workshopOrderId: 'order-9' })
    vi.mocked(vehiclesApi.useVehicle).mockImplementation(((id: string) => (id === 'veh-doc' ? vehicleResult : noVehicle)) as never)
    const idle = { mutateAsync: vi.fn(), isPending: false }
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue(idle as never)
    vi.mocked(workshopApi.useRegisterIntake).mockReturnValue(idle as never)
    vi.mocked(workshopApi.useWorkshopSearch).mockReturnValue({ data: undefined, isLoading: false } as never)
    vi.mocked(workshopApi.useWorkshopOrders).mockReturnValue({ data: { data: [] }, isLoading: false, refetch: vi.fn() } as never)
    vi.mocked(workshopApi.useLastKnownOdometer).mockReturnValue({ data: undefined } as never)
    vi.mocked(workshopApi.useCreateRegistrationIntake).mockReturnValue({ ...idle, data: appliedIntake } as never)
    vi.mocked(workshopApi.useRegistrationIntake).mockReturnValue({ data: appliedIntake } as never)
    vi.mocked(workshopApi.useApplyRegistrationIntake).mockReturnValue(idle as never)
    vi.mocked(workshopApi.useAbortRegistrationIntake).mockReturnValue(idle as never)
    vi.mocked(workshopApi.useDeleteRegistrationIntake).mockReturnValue(idle as never)
    vi.mocked(workshopApi.useRegistrationIntakeOrder).mockReturnValue({ mutateAsync: createRegistrationOrder, isPending: false } as never)
  })

  afterEach(() => cleanup())

  it('asks for the payment hint of the document holder before the order is created (AUT-2981)', () => {
    openRegistrationTab()

    expect(screen.getByTestId('payment-hint')).toHaveTextContent('cus-doc')
    expect(createRegistrationOrder).not.toHaveBeenCalled()
  })

  it('sends every visible field of the dialog with the order and opens the check-in', async () => {
    openRegistrationTab()
    type('order-intake-odometer', '84500')
    type('order-intake-fuel', '25')
    type('order-intake-notes', 'Bremsen quietschen')
    fireEvent.change(screen.getByLabelText(oi.internalNote), { target: { value: 'Stammkunde' } })
    fireEvent.click(screen.getByRole('button', { name: ss.pickup.tomorrow }))
    type('callbackPhone', '+43 660 2222222')
    type('approvalLimit', '250')
    fireEvent.change(screen.getByLabelText(ss.appointment.label), { target: { value: '10.12.2099' } })
    fireEvent.change(screen.getByLabelText(ss.appointment.timeLabel), { target: { value: '09:00' } })

    fireEvent.click(createButton())

    await waitFor(() => expect(createRegistrationOrder).toHaveBeenCalledTimes(1))
    expect(createRegistrationOrder).toHaveBeenCalledWith({
      id: 'intake-1',
      odometer: 84500,
      fuelLevel: 25,
      reportedIssue: 'Bremsen quietschen',
      notes: 'Stammkunde',
      expectedReportedIssue: '',
      expectedNotes: '',
      pickupPromisedAt: expect.any(String),
      callbackPhone: '+43 660 2222222',
      approvalLimitCents: 25_000,
      scheduledStartAt: '2099-12-10T08:00:00.000Z',
      scheduledEndAt: '2099-12-10T09:00:00.000Z',
    })
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/workshop/orders/order-9/check-in'))
  })

  it('sends the ticked §57a with the order and says when it is already in an open one (AUT-3922)', async () => {
    const overdue = { data: { ...vehicleResult.data, pickerl_due: { due_month: '2020-06', status: 'OVERDUE' } } }
    vi.mocked(vehiclesApi.useVehicle).mockImplementation(((id: string) => (id === 'veh-doc' ? overdue : noVehicle)) as never)
    createRegistrationOrder.mockResolvedValue({ workshopOrderId: 'order-9', pickerlTaskSkipped: true })
    openRegistrationTab()
    type('order-intake-odometer', '84500')
    type('order-intake-fuel', '25')

    expect(screen.getByText(oi.pickerlDue.due.replace('{{month}}', '06/2020'))).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: oi.pickerlDue.addTask }))
    fireEvent.click(createButton())

    await waitFor(() => expect(createRegistrationOrder).toHaveBeenCalledTimes(1))
    expect(createRegistrationOrder.mock.calls[0][0]).toMatchObject({ createPickerlTask: true, pickerlWithIntake: true, odometer: 84500, fuelLevel: 25 })
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(oi.pickerlDue.alreadyOpen))
  })

  it('has no fuel default: the button is disabled and names the reason', () => {
    openRegistrationTab()
    type('order-intake-odometer', '84500')

    expect(byId('order-intake-fuel').value).toBe('')
    expect(createButton()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(oi.reason.fuel)
    fireEvent.click(createButton())
    expect(createRegistrationOrder).not.toHaveBeenCalled()
  })

  it('refuses an out-of-range fuel level and sends exactly 0 (AUT-3920)', async () => {
    openRegistrationTab()
    type('order-intake-odometer', '84500')
    type('order-intake-fuel', '999')
    expect(createButton()).toBeDisabled()

    type('order-intake-fuel', '0')
    fireEvent.click(createButton())

    await waitFor(() => expect(createRegistrationOrder).toHaveBeenCalledWith(expect.objectContaining({ fuelLevel: 0 })))
  })

  it('shows a refused create in the dialog and keeps the typed values', async () => {
    createRegistrationOrder.mockRejectedValue(new Error('boom'))
    openRegistrationTab()
    type('order-intake-odometer', '84500')
    type('order-intake-fuel', '25')

    fireEvent.click(createButton())

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    expect(byId('order-intake-fuel').value).toBe('25')
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('asks to confirm the document first while there is no confirmed customer and vehicle', () => {
    vi.mocked(workshopApi.useRegistrationIntake).mockReturnValue({ data: undefined } as never)
    vi.mocked(workshopApi.useCreateRegistrationIntake).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    openRegistrationTab()

    expect(createButton()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(oi.reason.registration)
  })

  it('names the missing address of the document holder until it is completed (AUT-2479)', async () => {
    const complete = customer.current
    customer.current = { data: { ...complete.data, address_street: null, address_zip: null, address_city: null } }
    openRegistrationTab()
    type('order-intake-odometer', '84500')
    type('order-intake-fuel', '25')

    expect(createButton()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Straße, PLZ, Ort')
    fireEvent.change(screen.getByLabelText(/Straße/), { target: { value: 'Hauptstraße 1' } })
    fireEvent.change(screen.getByLabelText(/PLZ/), { target: { value: '1010' } })
    fireEvent.change(screen.getByLabelText(/^Ort/), { target: { value: 'Wien' } })
    fireEvent.click(screen.getByRole('button', { name: oi.completeCustomer.save }))

    await waitFor(() => expect(createButton()).toBeEnabled())
    customer.current = complete
  })

  const pressEscape = () => fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

  it('asks when only the missing data of the document holder is typed (AUT-3921)', () => {
    const complete = customer.current
    customer.current = { data: { ...complete.data, address_street: null } }
    openRegistrationTab()

    fireEvent.change(screen.getByLabelText(/Straße/), { target: { value: 'Ring 1' } })
    pressEscape()

    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    customer.current = complete
  })

  it('asks when only a Zulassungsschein file is picked (AUT-3921)', () => {
    vi.mocked(workshopApi.useRegistrationIntake).mockReturnValue({ data: undefined } as never)
    vi.mocked(workshopApi.useCreateRegistrationIntake).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    openRegistrationTab()

    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['x'], 'front.jpg', { type: 'image/jpeg' })] },
    })
    pressEscape()

    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })
})
