import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { StartServiceDialog } from './StartServiceDialog'
import * as workshopApi from '@/api/workshop'
import * as loanerApi from '@/api/loaner-vehicles'
import { deWorkshop } from '@/test/de-workshop'
import { intakeLoanerWindow } from '@/features/workshop/intake-loaner'

const ss = deWorkshop.startService
const lo = ss.loaner

const permissions = vi.hoisted(() => ({ value: new Set<string>() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({ permissions: permissions.value }) }))
vi.mock('@/api/workshop')
vi.mock('@/api/loaner-vehicles')
vi.mock('@/components/vehicles/VehicleNoticeBanner', () => ({ VehicleNoticeBanner: () => null }))
vi.mock('@/features/workshop/use-intake-notice-tasks', () => ({
  useIntakeNoticeTasks: () => ({
    selection: { candidateIds: new Set<string>(), isChecked: () => false, onToggle: () => undefined },
    attach: vi.fn().mockResolvedValue(undefined),
    reset: () => undefined,
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const vehicle = (id: string, displayName: string) => ({ id, displayName })
const availabilityOf = (data: unknown) => ({ data: { data }, isLoading: false, isError: false })
const ALLOWED = ['loaner.booking.create', 'loaner.vehicle.availability.read']

let bookMutateAsync: ReturnType<typeof vi.fn>

function mockOrderCreate() {
  const mutate = vi.fn((_d: unknown, opts: { onSuccess: (o: { id: string }) => Promise<void> }) => opts.onSuccess({ id: 'order-1' }))
  ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
}

async function fillIntake() {
  render(
    <MemoryRouter>
      <StartServiceDialog open onOpenChange={vi.fn()} customerId="c1" vehicleId="v1" vehicleDescription="VW Golf" />
    </MemoryRouter>,
  )
  fireEvent.change(await screen.findByLabelText(ss.odometer), { target: { value: '12000' } })
  fireEvent.change(screen.getByLabelText(ss.fuelLevel), { target: { value: '50' } })
}

describe('StartServiceDialog loaner booking (AUT-1953)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    permissions.value = new Set(ALLOWED)
    bookMutateAsync = vi.fn().mockResolvedValue({ id: 'booking-1' })
    vi.mocked(loanerApi.useCreateLoanerBooking).mockReturnValue({ mutateAsync: bookMutateAsync, isPending: false } as never)
    vi.mocked(loanerApi.useLoanerAvailability).mockReturnValue(
      availabilityOf([
        { vehicle: vehicle('l1', 'W-ERS1UA'), available: true },
        { vehicle: vehicle('l2', 'W-ERS2UA'), available: false },
      ]) as never,
    )
    mockOrderCreate()
  })
  afterEach(cleanup)

  it('shows free and occupied loaners for today and books the chosen one for the new order', async () => {
    await fillIntake()
    fireEvent.click(screen.getByLabelText(lo.needed))
    expect(screen.getByText(lo.free)).toBeInTheDocument()
    expect(screen.getByText(lo.occupied)).toBeInTheDocument()
    expect(screen.getByLabelText(/W-ERS2UA/)).toBeDisabled()
    fireEvent.click(screen.getByLabelText(/W-ERS1UA/))
    fireEvent.click(screen.getByRole('button', { name: ss.submit }))

    await waitFor(() => expect(bookMutateAsync).toHaveBeenCalledTimes(1))
    expect(bookMutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ loanerVehicleId: 'l1', customerId: 'c1', workshopOrderId: 'order-1' }),
    )
  })

  it('books nothing when no loaner is requested', async () => {
    await fillIntake()
    fireEvent.click(screen.getByRole('button', { name: ss.submit }))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(bookMutateAsync).not.toHaveBeenCalled()
  })

  it('shows the empty state when the site has no loaners', async () => {
    vi.mocked(loanerApi.useLoanerAvailability).mockReturnValue(availabilityOf([]) as never)
    await fillIntake()
    fireEvent.click(screen.getByLabelText(lo.needed))
    expect(screen.getByText(lo.empty)).toBeInTheDocument()
  })

  it('shows an error when availability fails to load', async () => {
    vi.mocked(loanerApi.useLoanerAvailability).mockReturnValue({ data: undefined, isLoading: false, isError: true } as never)
    await fillIntake()
    fireEvent.click(screen.getByLabelText(lo.needed))
    expect(screen.getByRole('alert')).toHaveTextContent(lo.loadError)
  })

  it('keeps the order and reports it when the booking fails', async () => {
    bookMutateAsync.mockRejectedValue(new Error('Konflikt'))
    await fillIntake()
    fireEvent.click(screen.getByLabelText(lo.needed))
    fireEvent.click(screen.getByLabelText(/W-ERS1UA/))
    fireEvent.click(screen.getByRole('button', { name: ss.submit }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.success).toHaveBeenCalledWith(ss.success)
  })

  it('hides the loaner block without loaner permissions', async () => {
    permissions.value = new Set(['loaner.vehicle.availability.read'])
    await fillIntake()
    expect(screen.queryByLabelText(lo.needed)).not.toBeInTheDocument()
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
})
