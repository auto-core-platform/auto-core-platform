import { act, cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import type { ReactElement } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StartServiceDialog } from './StartServiceDialog'
import * as workshopApi from '@/api/workshop'
import { expectFieldErrorLinked, expectFieldValid } from '@/test/form-a11y'
import deErrors from '../../../../../locales/de/errors.json'
import { deWorkshop } from '@/test/de-workshop'
import deCommon from '../../../../../locales/de/common.json'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import * as initI18n from '@/lib/i18n/init-i18n'
import { intakeLoanerWindow } from '@/features/workshop/intake-loaner'
import { stripLazyNamespacesForTest } from '@/test/lazy-namespace-test-helpers'

const ss = deWorkshop.startService
const oi = deWorkshop.orderIntake

function LocationProbe() {
  return <div data-testid="location">{useLocation().pathname}</div>
}

function render(ui: ReactElement) {
  return rtlRender(<MemoryRouter>{ui}<LocationProbe /></MemoryRouter>)
}

function mockFailingCreate(error: unknown) {
  const mutate = vi.fn((_data: unknown, opts: { onError: (e: unknown) => void }) => opts.onError(error))
  ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
}

function mockScheduledOrders(orders: unknown[]) {
  ;(workshopApi.useWorkshopOrders as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
    data: { data: orders },
    isLoading: false,
    refetch: vi.fn(),
  })
}

function scheduledOrder(offsetMs: number) {
  return {
    id: 'wo-1',
    order_number: 'WO-2026-0001',
    status: 'SCHEDULED',
    scheduled_start_at: new Date(Date.now() + offsetMs).toISOString(),
  }
}

async function fillAndSubmit() {
  fireEvent.change(await screen.findByLabelText(ss.odometer), { target: { value: '45000' } })
  fireEvent.change(screen.getByLabelText(ss.fuelLevel), { target: { value: '50' } })
  fireEvent.click(screen.getByRole('button', { name: ss.submit }))
}

async function fillIntake(props: { onOpenChange?: () => void; onCreated?: () => void } = {}) {
  render(
    <StartServiceDialog
      open
      onOpenChange={props.onOpenChange ?? vi.fn()}
      onCreated={props.onCreated}
      customerId="c1"
      vehicleId="v1"
      vehicleDescription="VW Golf"
    />,
  )
  fireEvent.change(await screen.findByLabelText(ss.odometer), { target: { value: '12000' } })
  fireEvent.change(screen.getByLabelText(ss.fuelLevel), { target: { value: '50' } })
}

async function submitWithOdometer() {
  await fillIntake()
  fireEvent.click(screen.getByRole('button', { name: ss.submit }))
}

vi.mock('@/api/workshop')
const loanerMock = vi.hoisted(() => ({
  permissions: new Set<string>(),
  availability: { data: undefined as unknown, isLoading: false, isError: false },
  book: vi.fn(),
}))
vi.mock('@/api/loaner-vehicles', () => ({
  useLoanerAvailability: () => loanerMock.availability,
  useCreateLoanerBooking: () => ({ mutateAsync: loanerMock.book, isPending: false }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({ permissions: loanerMock.permissions }) }))
const attachNoticeTasks = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
vi.mock('@/components/vehicles/VehicleNoticeBanner', () => ({ VehicleNoticeBanner: () => null }))
vi.mock('@/features/workshop/use-intake-notice-tasks', () => ({
  useIntakeNoticeTasks: () => ({
    selection: { candidateIds: new Set<string>(), isChecked: () => false, onToggle: () => undefined },
    attach: attachNoticeTasks,
    reset: () => undefined,
  }),
}))
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

describe('StartServiceDialog', () => {
  afterEach(() => {
    cleanup()
    void ensureNamespaceLoaded('workshop')
  })

  beforeEach(() => {
    vi.clearAllMocks()
    loanerMock.permissions = new Set<string>()
    loanerMock.availability = { data: undefined, isLoading: false, isError: false }
    ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    })
    mockScheduledOrders([])
  })

  it('links the required odometer error to its input', async () => {
    render(
      <StartServiceDialog
        open
        onOpenChange={vi.fn()}
        customerId="customer-1"
        vehicleId="vehicle-1"
        vehicleDescription="VW Golf"
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: ss.submit }))

    await screen.findAllByText(ss.required)
    expectFieldErrorLinked(screen.getByLabelText(ss.odometer), ss.required)
    // AUT-1815: fuel is not prefilled with 50 %, so an untouched field is a required error, not a saved value.
    expect(screen.getByLabelText(ss.fuelLevel)).toHaveValue(null)
    expectFieldErrorLinked(screen.getByLabelText(ss.fuelLevel), ss.required)
  })

  it('links the fuel level range error to its input', async () => {
    render(
      <StartServiceDialog
        open
        onOpenChange={vi.fn()}
        customerId="customer-1"
        vehicleId="vehicle-1"
        vehicleDescription="VW Golf"
      />,
    )

    fireEvent.change(await screen.findByLabelText(ss.odometer), { target: { value: '12000' } })
    fireEvent.change(screen.getByLabelText(ss.fuelLevel), { target: { value: '150' } })
    fireEvent.click(screen.getByRole('button', { name: ss.submit }))

    await screen.findByText(ss.fuelRange)
    expectFieldErrorLinked(screen.getByLabelText(ss.fuelLevel), ss.fuelRange)
    expectFieldValid(screen.getByLabelText(ss.odometer))
  })

  it('shows German start service copy when open after the workshop bundle loads', async () => {
    stripLazyNamespacesForTest()
    render(
      <StartServiceDialog
        open
        onOpenChange={vi.fn()}
        customerId="customer-1"
        vehicleId="vehicle-1"
        vehicleDescription="VW Golf"
      />,
    )

    expect(document.body.textContent).not.toMatch(/startService\./)
    expect(await screen.findByRole('heading', { name: ss.title })).toBeInTheDocument()
  })

  it('names the dialog and uses a tall retry when the workshop bundle fails', async () => {
    stripLazyNamespacesForTest()
    const ensureActual = initI18n.ensureNamespaceLoaded.bind(initI18n)
    for (const language of ['de', 'en'] as const) {
      i18n.removeResourceBundle(language, 'workshop')
    }
    const rejectSpy = vi.spyOn(initI18n, 'ensureNamespaceLoaded').mockImplementation((namespace) =>
      namespace === 'workshop' ? Promise.reject(new Error('chunk failed')) : ensureActual(namespace),
    )

    try {
      render(
        <StartServiceDialog
          open
          onOpenChange={vi.fn()}
          customerId="customer-1"
          vehicleId="vehicle-1"
          vehicleDescription="VW Golf"
        />,
      )

      expect(document.body.textContent).not.toMatch(/startService\./)
      expect(await screen.findByRole('heading', { name: deCommon.localeBundle.loadFailed })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: deCommon.localeBundle.retry })).toHaveClass('min-h-11')
    } finally {
      rejectSpy.mockRestore()
    }
  })

  it('renders no bundle gate copy while the dialog stays closed', () => {
    stripLazyNamespacesForTest()
    render(
      <StartServiceDialog
        open={false}
        onOpenChange={vi.fn()}
        customerId="customer-1"
        vehicleId="vehicle-1"
        vehicleDescription="VW Golf"
      />,
    )

    expect(screen.queryByText(deCommon.shell.loading)).not.toBeInTheDocument()
    expect(screen.queryByText(deCommon.localeBundle.loadFailed)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('409 VEHICLE_HAS_ACTIVE_ORDER shows the order number and an open link', async () => {
    mockFailingCreate({ status: 409, data: { code: 'VEHICLE_HAS_ACTIVE_ORDER', orderId: 'o-9', orderNumber: 'WO-2026-0009' } })
    await submitWithOdometer()

    const link = await screen.findByRole('button', { name: oi.openOrderNumber.replace('{{orderNumber}}', 'WO-2026-0009') })
    expect(screen.getByText(oi.activeOrderConflict.replace('{{orderNumber}}', 'WO-2026-0009'))).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
    fireEvent.click(link)
    expect(screen.getByTestId('location')).toHaveTextContent('/workshop/orders/o-9')
  })

  it('success toasts the order number with an open action and reports the created order', async () => {
    const order = { id: 'o-10', order_number: 'WO-2026-0010' }
    const mutate = vi.fn((_data: unknown, opts: { onSuccess: (o: typeof order) => Promise<void> }) => opts.onSuccess(order))
    ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
    const onCreated = vi.fn()
    render(
      <StartServiceDialog open onOpenChange={vi.fn()} customerId="c1" vehicleId="v1" vehicleDescription="VW Golf" onCreated={onCreated} />,
    )
    fireEvent.change(await screen.findByLabelText(ss.odometer), { target: { value: '87450' } })
    fireEvent.change(screen.getByLabelText(ss.fuelLevel), { target: { value: '25' } })
    fireEvent.click(screen.getByRole('button', { name: ss.submit }))

    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith(order))
    const [message, options] = vi.mocked(toast.success).mock.calls[0]
    expect(message).toBe(ss.success.replace('{{orderNumber}}', 'WO-2026-0010'))
    expect(options?.action).toMatchObject({ label: ss.openOrder })
    act(() => (options!.action as unknown as { onClick: () => void }).onClick())
    expect(screen.getByTestId('location')).toHaveTextContent('/workshop/orders/o-10')
  })

  it('sends the reported issue and the internal note as separate fields', async () => {
    const mutate = vi.fn()
    ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
    render(
      <StartServiceDialog open onOpenChange={vi.fn()} customerId="c1" vehicleId="v1" vehicleDescription="VW Golf" />,
    )
    fireEvent.change(await screen.findByLabelText(ss.odometer), { target: { value: '12000' } })
    fireEvent.change(screen.getByLabelText(ss.fuelLevel), { target: { value: '50' } })
    fireEvent.change(screen.getByLabelText(ss.reportedIssue), { target: { value: 'Bremsen vorne quietschen' } })
    fireEvent.change(screen.getByLabelText(ss.notes), { target: { value: 'Kunde wartet' } })
    fireEvent.click(screen.getByRole('button', { name: ss.submit }))

    await vi.waitFor(() => expect(mutate).toHaveBeenCalledTimes(1))
    expect(mutate.mock.calls[0][0]).toMatchObject({
      reportedIssue: 'Bremsen vorne quietschen',
      notes: 'Kunde wartet',
    })
  })

  it('omits empty reported issue and note from the payload', async () => {
    const mutate = vi.fn()
    ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
    await submitWithOdometer()

    await vi.waitFor(() => expect(mutate).toHaveBeenCalledTimes(1))
    const payload = mutate.mock.calls[0][0]
    expect(payload.reportedIssue).toBeUndefined()
    expect(payload.notes).toBeUndefined()
  })

  it('other errors toast the translated error message', async () => {
    mockFailingCreate({ status: 500, message: 'Boom' })
    await submitWithOdometer()

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith(deErrors.codes.HTTP_500))
    expect(toast.error).not.toHaveBeenCalledWith(ss.error)
    expect(screen.queryByRole('button', { name: /WO-/ })).not.toBeInTheDocument()
  })

  describe('scheduled appointment (AUT-1955)', () => {
    const DAY_MS = 24 * 60 * 60 * 1000
    const renderDialog = () =>
      render(<StartServiceDialog open onOpenChange={vi.fn()} customerId="c1" vehicleId="v1" vehicleDescription="VW Golf" />)

    it('blocks the submit for an appointment of another day until a choice is made', async () => {
      mockScheduledOrders([scheduledOrder(2 * DAY_MS)])
      const mutate = vi.fn()
      ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
      renderDialog()
      await fillAndSubmit()
      expect(await screen.findByText(ss.scheduled.required)).toBeInTheDocument()
      expect(mutate).not.toHaveBeenCalled()
      expect(screen.getByRole('radio', { name: ss.scheduled.take })).not.toBeChecked()
    })

    it('sends scheduledOrderId and names the accepted order in the toast', async () => {
      mockScheduledOrders([scheduledOrder(2 * DAY_MS)])
      const mutate = vi.fn((_data: unknown, opts: { onSuccess: (o: unknown) => Promise<void> }) =>
        opts.onSuccess({ id: 'wo-1', order_number: 'WO-2026-0001' }),
      )
      ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
      renderDialog()
      fireEvent.click(await screen.findByRole('radio', { name: ss.scheduled.take }))
      await fillAndSubmit()
      await waitFor(() => expect(mutate).toHaveBeenCalled())
      expect(mutate.mock.calls[0][0]).toMatchObject({ scheduledOrderId: 'wo-1' })
      expect(toast.success).toHaveBeenCalledWith(ss.successTaken.replace('{{orderNumber}}', 'WO-2026-0001'), expect.anything())
    })

    it('sends createSeparate for a new order', async () => {
      mockScheduledOrders([scheduledOrder(2 * DAY_MS)])
      const mutate = vi.fn()
      ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
      renderDialog()
      fireEvent.click(await screen.findByRole('radio', { name: ss.scheduled.separate }))
      await fillAndSubmit()
      await waitFor(() => expect(mutate).toHaveBeenCalled())
      const payload = mutate.mock.calls[0][0] as Record<string, unknown>
      expect(payload.createSeparate).toBe(true)
      expect(payload).not.toHaveProperty('scheduledOrderId')
    })

    it('pre-selects the appointment of today', async () => {
      mockScheduledOrders([scheduledOrder(0)])
      renderDialog()
      expect(await screen.findByRole('radio', { name: ss.scheduled.take })).toBeChecked()
    })

    it('shows no choice without an appointment', async () => {
      renderDialog()
      await screen.findByLabelText(ss.odometer)
      expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    })
  })

  describe('loaner at intake (AUT-1953)', () => {
    const lo = ss.loaner
    const availableOf = (data: unknown[]) => ({ data: { data }, isLoading: false, isError: false })

    function mockOrderCreated() {
      const mutate = vi.fn((_d: unknown, opts: { onSuccess: (o: { id: string, order_number: string }) => Promise<void> }) => opts.onSuccess({ id: 'order-1', order_number: 'WO-2026-0010' }))
      ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
    }

    beforeEach(() => {
      loanerMock.permissions = new Set(['loaner.booking.create', 'loaner.vehicle.availability.read'])
      loanerMock.book.mockResolvedValue({ id: 'booking-1' })
      mockOrderCreated()
    })

    it('books nothing when no loaner is requested', async () => {
      loanerMock.availability = availableOf([{ vehicle: { id: 'l1', displayName: 'W-ERS1UA' }, available: true }])
      await submitWithOdometer()
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(ss.success.replace('{{orderNumber}}', 'WO-2026-0010'), expect.anything()))
      expect(loanerMock.book).not.toHaveBeenCalled()
    })

    it('shows the empty state when the site has no loaners', async () => {
      loanerMock.availability = availableOf([])
      await fillIntake()
      fireEvent.click(screen.getByLabelText(lo.needed))
      expect(screen.getByText(lo.empty)).toBeInTheDocument()
    })

    it('shows an error when availability fails to load', async () => {
      loanerMock.availability = { data: undefined, isLoading: false, isError: true }
      await fillIntake()
      fireEvent.click(screen.getByLabelText(lo.needed))
      expect(screen.getByRole('alert')).toHaveTextContent(lo.loadError)
    })

    it('keeps the order and tells the user when the booking fails', async () => {
      loanerMock.book.mockRejectedValue(new Error('Konflikt'))
      loanerMock.availability = availableOf([{ vehicle: { id: 'l1', displayName: 'W-ERS1UA' }, available: true }])
      const onOpenChange = vi.fn()
      const onCreated = vi.fn()
      await fillIntake({ onOpenChange, onCreated })
      fireEvent.click(screen.getByLabelText(lo.needed))
      fireEvent.click(screen.getByLabelText(/W-ERS1UA/))
      fireEvent.click(screen.getByRole('button', { name: ss.submit }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(lo.bookFailed, { description: deErrors.generic.unexpected }))
      expect(toast.success).toHaveBeenCalledWith(ss.success.replace('{{orderNumber}}', 'WO-2026-0010'), expect.anything())
      expect(onOpenChange).toHaveBeenCalledWith(false)
      expect(onCreated).toHaveBeenCalledWith({ id: 'order-1', order_number: 'WO-2026-0010' })
    })
  })

  describe('offerCheckIn (AUT-1952)', () => {
    function mockSuccessfulCreate() {
      const mutate = vi.fn((_d: unknown, opts: { onSuccess: (o: { id: string, order_number: string }) => Promise<void> }) => opts.onSuccess({ id: 'order-9', order_number: 'WO-2026-0010' }))
      ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
    }

    async function fillAndClick(name: string) {
      render(
        <StartServiceDialog open onOpenChange={vi.fn()} customerId="c1" vehicleId="v1" vehicleDescription="VW Golf" offerCheckIn />,
      )
      fireEvent.change(await screen.findByLabelText(ss.odometer), { target: { value: '12000' } })
      fireEvent.change(screen.getByLabelText(ss.fuelLevel), { target: { value: '50' } })
      fireEvent.click(screen.getByRole('button', { name }))
    }

    it('opens the check-in of the new order after Service starten', async () => {
      mockSuccessfulCreate()
      await fillAndClick(ss.submit)
      await vi.waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/workshop/orders/order-9/check-in'))
    })

    it('stays on the page with Check-in später', async () => {
      mockSuccessfulCreate()
      await fillAndClick(ss.checkInLater)
      await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith(ss.successCheckInLater.replace('{{orderNumber}}', 'WO-2026-0010'), expect.anything()))
      expect(screen.getByTestId('location').textContent).toBe('/')
    })

    it('does not offer the later button without offerCheckIn', async () => {
      render(<StartServiceDialog open onOpenChange={vi.fn()} customerId="c1" vehicleId="v1" vehicleDescription="VW Golf" />)
      await screen.findByLabelText(ss.odometer)
      expect(screen.queryByRole('button', { name: ss.checkInLater })).toBeNull()
    })
  })
})

describe('intakeLoanerWindow', () => {
  it('spans from now to the end of the same local day', () => {
    const now = new Date(2026, 11, 10, 9, 30)
    const { from, to } = intakeLoanerWindow(now)
    expect(from).toBe(now.toISOString())
    const end = new Date(to)
    expect([end.getFullYear(), end.getMonth(), end.getDate(), end.getHours()]).toEqual([2026, 11, 10, 23])
  })

  it('stays at least one hour long late in the evening', () => {
    const now = new Date(2026, 11, 10, 23, 45)
    const { from, to } = intakeLoanerWindow(now)
    expect(new Date(to).getTime() - new Date(from).getTime()).toBe(60 * 60 * 1000)
  })
})
