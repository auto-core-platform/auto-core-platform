import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { toast } from 'sonner'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import LoanerVehiclesPage from './LoanerVehiclesPage'
import { loanerDay } from './loaner-due-dates'
import { LoanerVehicleEditDialog } from './LoanerVehicleEditDialog'
import { toLocalDateTimeInput as toLocalInput } from './loaner-datetime'
import * as extendApi from '@/api/loaner-booking-extend'
import * as updateApi from '@/api/loaner-booking-update'
import * as loanerApi from '@/api/loaner-vehicles'
import * as workshopApi from '@/api/workshop'

vi.mock('@/api/loaner-vehicles')
vi.mock('@/api/loaner-booking-extend')
vi.mock('@/api/loaner-booking-update')
vi.mock('@/api/workshop')
const accessRole = vi.hoisted(() => ({ current: 'SALES' as 'SALES' | 'TECH' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(accessRole.current) }))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({
    onChange,
  }: {
    onChange: (customer: { id: string; last_name: string }) => void
  }) => (
    <button
      type='button'
      data-testid='customer-search'
      onClick={() => onChange({ id: 'cust-1', last_name: 'Customer' })}
    >
      Kunde wählen
    </button>
  ),
}))
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

const mockFleetVehicle = {
  id: 'loaner-1',
  siteId: 'site-1',
  vehicleId: 'veh-1',
  displayName: 'Golf Ersatz',
  status: 'AVAILABLE' as const,
  dailyRateCents: null,
  insuranceNote: null,
  active: true,
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-01T10:00:00.000Z',
  vehicle: {
    id: 'veh-1',
    make: 'VW',
    model: 'Golf',
    year: 2021,
    plate: 'W-LOAN 1',
    vin: null,
  },
}

const reservedBooking = {
  id: 'booking-reserved',
  loanerVehicleId: 'loaner-1',
  workshopOrderId: null,
  customerId: 'cust-1',
  plannedFrom: '2026-10-10T08:00:00.000Z',
  plannedTo: '2026-10-12T18:00:00.000Z',
  status: 'RESERVED' as const,
  handedOverAt: null,
  returnedAt: null,
  odometerOut: null,
  odometerIn: null,
  fuelOut: null,
  fuelIn: null,
  driverLicenceChecked: false,
  licenceCheckedById: null,
  notes: null,
  createdAt: '2026-10-09T10:00:00.000Z',
  updatedAt: '2026-10-09T10:00:00.000Z',
  customer: {
    id: 'cust-1',
    firstName: 'Demo',
    lastName: 'Kunde',
    companyName: null,
  },
}

const handedOverBooking = {
  ...reservedBooking,
  id: 'booking-handed',
  status: 'HANDED_OVER' as const,
  handedOverAt: '2026-10-10T09:00:00.000Z',
  odometerOut: 1000,
  fuelOut: 80,
  driverLicenceChecked: true,
}

const returnCostPreview = {
  dailyRateCents: 3900,
  plannedDays: 2,
  actualDays: 3,
  lateDays: 1,
  suggestedCents: 11700,
  fuelOut: 80,
  workshopOrderId: 'order-1',
  orderInvoiced: false,
  splitInvoicingEnabled: true,
}

/** Days from now on a full minute, as a `datetime-local` field keeps it. */
const fromNowOnTheMinute = (days: number) => new Date(Math.floor(Date.now() / 60_000) * 60_000 + days * 86_400_000).toISOString()

describe('LoanerVehiclesPage', () => {
  const updateVehicleMutate = vi.fn()
  const createBookingMutate = vi.fn()
  const handOverMutate = vi.fn()
  const returnMutate = vi.fn()
  const extendMutate = vi.fn()
  const noShowMutate = vi.fn()
  const updateBookingMutate = vi.fn()
  const createOrderMutate = vi.fn()
  const linkDamageOrderMutate = vi.fn()
  const repairDamagesMutate = vi.fn()

  beforeEach(() => {
    updateBookingMutate.mockResolvedValue({})
    accessRole.current = 'SALES'
    noShowMutate.mockResolvedValue({})
    createBookingMutate.mockResolvedValue({})
    handOverMutate.mockResolvedValue({})
    returnMutate.mockResolvedValue({})
    extendMutate.mockResolvedValue({})
    updateVehicleMutate.mockResolvedValue({})

    vi.mocked(workshopApi.useWorkshopSearch).mockReturnValue({
      data: { data: { vehicles: [], customers: [] }, meta: { total: 0, page: 1, limit: 0, totalPages: 0 } },
      isLoading: false,
    } as unknown as ReturnType<typeof workshopApi.useWorkshopSearch>)

    vi.mocked(workshopApi.useWorkshopOrders).mockReturnValue({
      data: { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 0 } },
      isLoading: false,
    } as unknown as ReturnType<typeof workshopApi.useWorkshopOrders>)

    vi.mocked(loanerApi.useLoanerFleet).mockReturnValue({
      data: { data: [mockFleetVehicle] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerFleet>)

    vi.mocked(loanerApi.useOverdueLoanerBookings).mockReturnValue({
      data: { data: [] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useOverdueLoanerBookings>)

    vi.mocked(loanerApi.useNotPickedUpLoanerBookings).mockReturnValue({
      data: { data: [] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useNotPickedUpLoanerBookings>)

    vi.mocked(loanerApi.useNoShowLoanerBooking).mockReturnValue({
      mutateAsync: noShowMutate,
      isPending: false,
    } as unknown as ReturnType<typeof loanerApi.useNoShowLoanerBooking>)

    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [reservedBooking] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)

    vi.mocked(loanerApi.useLoanerBookingHistory).mockReturnValue({
      data: undefined,
      isFetching: false,
      isError: false,
      hasNextPage: false,
      fetchNextPage: vi.fn(),
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookingHistory>)

    vi.mocked(loanerApi.useLoanerAvailability).mockReturnValue({
      data: {
        from: '2026-12-07T07:00:00.000Z',
        to: '2026-12-07T16:00:00.000Z',
        asOf: '2026-12-06T10:00:00.000Z',
        data: [{ vehicle: mockFleetVehicle, available: true }],
      },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerAvailability>)
    vi.mocked(loanerApi.getLoanerBookingCustomerLabel).mockImplementation(
      (booking) => booking.customer?.lastName ?? booking.customerId ?? '',
    )

    vi.mocked(loanerApi.useCreateLoanerVehicle).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof loanerApi.useCreateLoanerVehicle>)

    vi.mocked(loanerApi.useCreateLoanerBooking).mockReturnValue({
      mutateAsync: createBookingMutate,
      isPending: false,
    } as unknown as ReturnType<typeof loanerApi.useCreateLoanerBooking>)

    vi.mocked(loanerApi.useCancelLoanerBooking).mockReturnValue({
      mutate: vi.fn(),
    } as unknown as ReturnType<typeof loanerApi.useCancelLoanerBooking>)

    vi.mocked(loanerApi.useLoanerLastOdometer).mockReturnValue({
      data: undefined,
    } as unknown as ReturnType<typeof loanerApi.useLoanerLastOdometer>)

    vi.mocked(loanerApi.useHandOverLoanerBooking).mockReturnValue({
      mutateAsync: handOverMutate,
      isPending: false,
    } as unknown as ReturnType<typeof loanerApi.useHandOverLoanerBooking>)

    vi.mocked(extendApi.useExtendLoanerBooking).mockReturnValue({
      mutateAsync: extendMutate,
      isPending: false,
    } as unknown as ReturnType<typeof extendApi.useExtendLoanerBooking>)

    vi.mocked(updateApi.useUpdateLoanerBooking).mockReturnValue({
      mutateAsync: updateBookingMutate,
      isPending: false,
    } as unknown as ReturnType<typeof updateApi.useUpdateLoanerBooking>)

    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: undefined,
    } as unknown as ReturnType<typeof workshopApi.useWorkshopOrder>)

    vi.mocked(loanerApi.useLoanerReturnCostPreview).mockReturnValue({
      data: returnCostPreview,
    } as unknown as ReturnType<typeof loanerApi.useLoanerReturnCostPreview>)

    vi.mocked(loanerApi.useUpdateLoanerVehicle).mockReturnValue({
      mutateAsync: updateVehicleMutate,
      isPending: false,
    } as unknown as ReturnType<typeof loanerApi.useUpdateLoanerVehicle>)

    linkDamageOrderMutate.mockReset()
    linkDamageOrderMutate.mockResolvedValue({ updated: 1 })
    repairDamagesMutate.mockReset()
    repairDamagesMutate.mockResolvedValue({ updated: 1 })
    vi.mocked(loanerApi.useOpenLoanerDamageOrder).mockReturnValue({
      mutateAsync: linkDamageOrderMutate,
      isPending: false,
    } as unknown as ReturnType<typeof loanerApi.useOpenLoanerDamageOrder>)
    vi.mocked(loanerApi.useRepairLoanerDamages).mockReturnValue({
      mutateAsync: repairDamagesMutate,
      isPending: false,
    } as unknown as ReturnType<typeof loanerApi.useRepairLoanerDamages>)

    vi.mocked(loanerApi.useReturnLoanerBooking).mockReturnValue({
      mutateAsync: returnMutate,
      isPending: false,
    } as unknown as ReturnType<typeof loanerApi.useReturnLoanerBooking>)

    mockKnownDamages([])
    vi.mocked(loanerApi.useLoanerBooking).mockReturnValue({
      data: undefined,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBooking>)
    vi.mocked(loanerApi.useLoanerDamagePhoto).mockReturnValue({
      data: undefined,
      isError: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerDamagePhoto>)
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({
      mutateAsync: createOrderMutate,
      isPending: false,
    } as unknown as ReturnType<typeof workshopApi.useCreateWorkshopOrder>)
  })

  function mockKnownDamages(data: Array<Record<string, unknown>>) {
    vi.mocked(loanerApi.useLoanerVehicleDamages).mockReturnValue({
      data: { data },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerVehicleDamages>)
  }

  function addNewDamage(zone: string, note: string) {
    fireEvent.click(screen.getByRole('button', { name: zone }))
    fireEvent.change(screen.getByLabelText('Beschreibung'), { target: { value: note } })
    fireEvent.click(screen.getByRole('button', { name: 'Schaden hinzufügen' }))
  }

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  function renderPage(initialPath = '/workshop/loaner-vehicles?vehicle=loaner-1') {
    return render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={[initialPath]}>
          <LoanerVehiclesPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }

  it('AUT-2017: marks the vehicle from ?vehicle= as selected and clears it on the second click', async () => {
    renderPage()
    const row = (await screen.findAllByText('Golf Ersatz'))
      .map((node) => node.closest('[data-table-row="true"]'))
      .find(Boolean) as HTMLElement
    expect(row).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(row)
    await waitFor(() => expect(row).toHaveAttribute('aria-selected', 'false'))
    fireEvent.click(row)
    await waitFor(() => expect(row).toHaveAttribute('aria-selected', 'true'))
  })

  it('WHEN a list search matches nothing THEN the week view, which has no search box, still shows the vehicle', () => {
    renderPage('/workshop/loaner-vehicles?search=zzzz')
    expect(screen.queryByText('Golf Ersatz')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: 'Woche' }))

    expect(screen.getByTestId('loaner-week-row-loaner-1')).toBeInTheDocument()
  })

  it('renders fleet header with overdue badge', () => {
    vi.mocked(loanerApi.useOverdueLoanerBookings).mockReturnValue({
      data: {
        data: [
          {
            ...handedOverBooking,
            id: 'booking-overdue',
            plannedTo: '2026-10-01T18:00:00.000Z',
          },
        ],
      },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useOverdueLoanerBookings>)

    renderPage()

    expect(screen.getByRole('heading', { name: 'Ersatzfahrzeuge' })).toBeInTheDocument()
    expect(screen.getByText('1 überfällig')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Ersatzfahrzeug$/ })).toBeInTheDocument()
    expect(within(screen.getByRole('table')).getByText('Golf Ersatz')).toBeInTheDocument()
  })

  it('lists a not picked up reservation with hand over, no-show and cancel, outside the overdue badge', async () => {
    vi.mocked(loanerApi.useNotPickedUpLoanerBookings).mockReturnValue({
      data: { data: [reservedBooking] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useNotPickedUpLoanerBookings>)

    renderPage('/workshop/loaner-vehicles')

    expect(screen.getByText('Nicht abgeholt')).toBeInTheDocument()
    expect(screen.getByText(/^Abholung war:/)).toBeInTheDocument()
    expect(screen.queryByText('Überfällige Rückgaben')).not.toBeInTheDocument()
    expect(screen.queryByText(/überfällig$/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Übergabe' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Nicht erschienen' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stornieren' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Rückgabe' })).not.toBeInTheDocument()
  })

  it('shows no not-picked-up card when nothing is waiting', () => {
    renderPage('/workshop/loaner-vehicles')

    expect(screen.queryByText('Nicht abgeholt')).not.toBeInTheDocument()
  })

  it('creates a booking with the expected payload', async () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Buchung' }))
    fireEvent.click(screen.getByTestId('customer-search'))
    fireEvent.click(screen.getByRole('button', { name: 'Buchung anlegen' }))

    await waitFor(() => {
      expect(createBookingMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          loanerVehicleId: 'loaner-1',
          customerId: 'cust-1',
        }),
      )
    })
  })

  it('WHEN a note is typed THEN the booking is created with the trimmed note', async () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Buchung' }))
    fireEvent.click(screen.getByTestId('customer-search'))
    fireEvent.change(screen.getByLabelText('Notiz (optional)'), { target: { value: '  Kindersitz gewünscht ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buchung anlegen' }))

    await waitFor(() => {
      expect(createBookingMutate).toHaveBeenCalledWith(expect.objectContaining({ notes: 'Kindersitz gewünscht' }))
    })
  })

  function openNewBooking(dailyRateCents: number | null | undefined) {
    vi.mocked(loanerApi.useLoanerFleet).mockReturnValue({
      data: { data: [{ ...mockFleetVehicle, dailyRateCents }] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerFleet>)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Buchung' }))
    fireEvent.click(screen.getByTestId('customer-search'))
    return within(screen.getByRole('dialog'))
  }

  it('AUT-3994: WHEN a booking is opened THEN the rate is prefilled and an untouched rate is not sent', async () => {
    const dialog = openNewBooking(3900)
    expect(dialog.getByLabelText('Tagessatz inkl. USt')).toHaveValue('39,00')
    fireEvent.click(dialog.getByRole('button', { name: 'Buchung anlegen' }))

    await waitFor(() => expect(createBookingMutate).toHaveBeenCalled())
    expect(createBookingMutate.mock.calls[0]?.[0]).not.toHaveProperty('dailyRateCents')
  })

  it('AUT-3994: WHEN the loan is made free THEN a reason is required and sent with the booking', async () => {
    const dialog = openNewBooking(3900)
    fireEvent.change(dialog.getByLabelText('Tagessatz inkl. USt'), { target: { value: '0' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Buchung anlegen' }))
    expect(toast.error).toHaveBeenCalledWith('Grund für kostenlos angeben')
    expect(createBookingMutate).not.toHaveBeenCalled()

    fireEvent.change(dialog.getByLabelText('Grund für kostenlos *'), { target: { value: 'Kulanz' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Buchung anlegen' }))
    await waitFor(() =>
      expect(createBookingMutate).toHaveBeenCalledWith(expect.objectContaining({ dailyRateCents: 0, dailyRateReason: 'Kulanz' })),
    )
  })

  it('AUT-3994: WHEN the API hides rates THEN the booking dialog has no rate field', () => {
    const dialog = openNewBooking(undefined)
    expect(dialog.queryByLabelText('Tagessatz inkl. USt')).not.toBeInTheDocument()
  })

  it('AUT-3994: WHEN a reserved booking is edited THEN its agreed rate is shown and only the change is sent', async () => {
    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [{ ...reservedBooking, dailyRateCents: 2500, dailyRateReason: null }] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByLabelText('Tagessatz inkl. USt')).toHaveValue('25,00')
    fireEvent.change(dialog.getByLabelText('Tagessatz inkl. USt'), { target: { value: '30' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Speichern' }))

    await waitFor(() =>
      expect(updateBookingMutate).toHaveBeenCalledWith({ id: 'booking-reserved', data: { dailyRateCents: 3000 } }),
    )
  })

  it('WHEN a reserved booking is edited THEN the dialog is prefilled and only the changed fields are sent', async () => {
    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [{ ...reservedBooking, notes: 'Alt' }] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))
    expect(screen.getByRole('heading', { name: 'Buchung bearbeiten' })).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByLabelText('Geplant von')).toHaveValue(toLocalInput(reservedBooking.plannedFrom))
    expect(within(screen.getByRole('dialog')).getByLabelText('Notiz (optional)')).toHaveValue('Alt')
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Geplant von'), { target: { value: '2026-10-10T11:00' } })
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Notiz (optional)'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(updateBookingMutate).toHaveBeenCalledWith({
        id: 'booking-reserved',
        data: { plannedFrom: new Date('2026-10-10T11:00').toISOString(), notes: null },
      })
    })
    expect(toast.success).toHaveBeenCalledWith('Buchung geändert')
  })

  it('WHEN only the note changes THEN no period or order is sent', async () => {
    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [{ ...reservedBooking, workshopOrderId: 'order-1', workshopOrder: { id: 'order-1', orderNumber: 'WO-1' } }] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Notiz (optional)'), {
      target: { value: 'Kunde informiert' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(updateBookingMutate).toHaveBeenCalledWith({ id: 'booking-reserved', data: { notes: 'Kunde informiert' } })
    })
  })

  it('WHEN the new period overlaps another booking THEN the dialog names the booked period and stays open', async () => {
    // The API names only the booked period (no customer) when a reserved booking is moved.
    updateBookingMutate.mockRejectedValue(
      Object.assign(new Error('overlap'), {
        data: { code: 'LOANER_BOOKING_OVERLAP', bookedFrom: '13.10.2026 10:00', bookedTo: '15.10.2026 20:00' },
      }),
    )
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    expect(await screen.findByText('Der Wagen ist von 13.10.2026 10:00 bis 15.10.2026 20:00 bereits gebucht')).toHaveAttribute('role', 'alert')
    expect(screen.getByRole('heading', { name: 'Buchung bearbeiten' })).toBeInTheDocument()
  })

  it('WHEN the end is before the start THEN edit is rejected without a request', () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Geplant bis'), { target: { value: '2026-10-01T08:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    expect(updateBookingMutate).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Ende muss nach dem Start liegen')
  })

  it('WHEN a booking is handed over THEN it has no edit button', () => {
    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [handedOverBooking] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
    renderPage()

    expect(screen.queryByRole('button', { name: 'Bearbeiten' })).not.toBeInTheDocument()
  })

  it('WHEN a booking has a note THEN the timeline shows it cut short with "mehr"', () => {
    const longNote = 'Kundin kommt eine Stunde später, Kindersitz gewünscht und Rückgabe bitte telefonisch bestätigen, danach weitergeben.'
    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [{ ...reservedBooking, notes: longNote }] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
    renderPage()

    const note = screen.getByTestId('loaner-note-booking-reserved')
    expect(note).not.toHaveTextContent('danach weitergeben')
    fireEvent.click(within(note).getByRole('button', { name: 'mehr' }))
    expect(note).toHaveTextContent('danach weitergeben')
    fireEvent.click(within(note).getByRole('button', { name: 'weniger' }))
    expect(note).not.toHaveTextContent('danach weitergeben')
  })

  it('WHEN a handed-over booking is overdue THEN the overdue card shows its note', () => {
    vi.mocked(loanerApi.useOverdueLoanerBookings).mockReturnValue({
      data: { data: [{ ...handedOverBooking, id: 'booking-overdue', notes: 'Kunde telefonisch nicht erreichbar' }] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useOverdueLoanerBookings>)
    renderPage('/workshop/loaner-vehicles')

    expect(screen.getByTestId('loaner-note-booking-overdue')).toHaveTextContent('Kunde telefonisch nicht erreichbar')
  })

  it('WHEN a booking has no note THEN no note line is rendered', () => {
    renderPage()

    expect(screen.queryByTestId('loaner-note-booking-reserved')).not.toBeInTheDocument()
  })

  it('blocks hand-over until the licence checkbox is checked', async () => {
    const { toast } = await import('sonner')
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Übergabe' }))
    fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '12000' } })
    fireEvent.click(screen.getByRole('radio', { name: '¾' }))
    fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))

    expect(screen.getByText('Führerschein muss bestätigt werden')).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
    expect(handOverMutate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByLabelText('Führerschein geprüft'))

    fireEvent.click(screen.getByLabelText('Ohne Ablaufdatum'))
    fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))

    await waitFor(() => {
      expect(handOverMutate).toHaveBeenCalledWith({
        id: 'booking-reserved',
        data: expect.objectContaining({
          odometerOut: 12000,
          fuelOut: 75,
          driverLicenceChecked: true,
        }),
      })
    })
  })

  describe('early hand-over (AUT-2019)', () => {
    const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()

    function showReservedStartingIn(hours: number) {
      vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
        data: { data: [{ ...reservedBooking, plannedFrom: inHours(hours), plannedTo: inHours(hours + 10) }] },
        isLoading: false,
      } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
      renderPage()
      // A pickup today is also listed under "Heute zu tun"; both buttons open the same dialog.
      fireEvent.click(screen.getAllByRole('button', { name: 'Übergabe' })[0]!)
      fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '12000' } })
      fireEvent.click(screen.getByRole('radio', { name: '¾' }))
      fireEvent.click(screen.getByLabelText('Führerschein geprüft'))
      fireEvent.click(screen.getByLabelText('Ohne Ablaufdatum'))
    }

    it('WHEN the reservation starts tomorrow THEN saving needs the confirmation and then sends it', async () => {
      showReservedStartingIn(24)

      expect(screen.getByTestId('handover-early-confirm')).toHaveTextContent('Beginn auf jetzt setzen')
      fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))
      expect(screen.getByText('Bitte bestätigen: Beginn wird auf jetzt gesetzt')).toBeInTheDocument()
      expect(handOverMutate).not.toHaveBeenCalled()

      fireEvent.click(screen.getByLabelText(/Beginn auf jetzt setzen/))
      fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))
      await waitFor(() =>
        expect(handOverMutate).toHaveBeenCalledWith({
          id: 'booking-reserved',
          data: expect.objectContaining({ odometerOut: 12000, confirmEarlyHandover: true }),
        }),
      )
    })

    it('WHEN the reservation starts within 2 hours THEN no confirmation is shown or sent', async () => {
      showReservedStartingIn(1)

      expect(screen.queryByTestId('handover-early-confirm')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))
      await waitFor(() => expect(handOverMutate).toHaveBeenCalled())
      expect(handOverMutate.mock.calls[0][0].data.confirmEarlyHandover).toBeUndefined()
    })
  })

  it('WHEN the vehicle has known damage THEN hand-over shows it and needs the confirmation', async () => {
    mockKnownDamages([
      { id: 'd-1', loanerVehicleId: 'loaner-1', zone: 'REAR_RIGHT', note: 'Kratzer Stoßstange', hasPhoto: false, createdAt: '2026-12-01T08:00:00.000Z' },
    ])
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Übergabe' }))
    expect(screen.getByTestId('loaner-damage-known')).toHaveTextContent('Kratzer Stoßstange')
    fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '12000' } })
    fireEvent.click(screen.getByRole('radio', { name: '¾' }))
    fireEvent.click(screen.getByLabelText('Führerschein geprüft'))
    fireEvent.click(screen.getByLabelText('Ohne Ablaufdatum'))
    fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))

    expect(screen.getByText('Bekannte Schäden bestätigen')).toBeInTheDocument()
    expect(handOverMutate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByLabelText('Bekannte Schäden geprüft'))
    fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))
    await waitFor(() =>
      expect(handOverMutate).toHaveBeenCalledWith({
        id: 'booking-reserved',
        data: expect.objectContaining({ odometerOut: 12000, fuelOut: 75, newDamages: undefined }),
      }),
    )
  })

  it('WHEN the vehicle has no known damage THEN hand-over shows the empty state without a confirmation', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Übergabe' }))
    expect(screen.getByTestId('loaner-damage-empty')).toHaveTextContent('Keine bekannten Schäden')
    expect(screen.queryByLabelText('Bekannte Schäden geprüft')).not.toBeInTheDocument()
  })

  it('WHEN a new damage is added at return THEN it is sent with its position and follow-up actions are offered', async () => {
    returnMutate.mockResolvedValue({ id: 'booking-handed', loanerVehicleId: 'loaner-1', newDamageCount: 1 })
    openReturnDialog()

    fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '1100' } })
    fireEvent.click(screen.getByRole('radio', { name: '⅝' }))
    addNewDamage('Hinten rechts', 'Kratzer Stoßstange')
    expect(screen.getByTestId('loaner-damage-drafts')).toHaveTextContent('Kratzer Stoßstange')
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))

    await waitFor(() => {
      expect(returnMutate).toHaveBeenCalledWith({
        id: 'booking-handed',
        data: expect.objectContaining({ newDamages: [{ zone: 'REAR_RIGHT', note: 'Kratzer Stoßstange', photoDataUrl: undefined }] }),
      })
    })
    const followUp = await screen.findByTestId('loaner-damage-followup')
    fireEvent.click(within(followUp).getByRole('button', { name: 'Wagen in Werkstatt' }))
    await waitFor(() => expect(updateVehicleMutate).toHaveBeenCalledWith({ id: 'loaner-1', data: { status: 'MAINTENANCE' } }))
  })

  it('WHEN the vehicle has known damage THEN the return dialog lists it', () => {
    mockKnownDamages([
      { id: 'd-1', loanerVehicleId: 'loaner-1', zone: 'REAR_RIGHT', note: 'Kratzer Stoßstange', hasPhoto: false, createdAt: '2026-12-01T08:00:00.000Z' },
    ])
    openReturnDialog()
    expect(screen.getByTestId('loaner-damage-known')).toHaveTextContent('Kratzer Stoßstange')
    expect(screen.queryByTestId('loaner-damage-empty')).not.toBeInTheDocument()
  })

  it('WHEN the known damages failed to load THEN the hand-over is not saved', () => {
    vi.mocked(loanerApi.useLoanerVehicleDamages).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    } as unknown as ReturnType<typeof loanerApi.useLoanerVehicleDamages>)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Übergabe' }))
    fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '12000' } })
    fireEvent.click(screen.getByRole('radio', { name: '¾' }))
    fireEvent.click(screen.getByLabelText('Führerschein geprüft'))
    fireEvent.click(screen.getByLabelText('Ohne Ablaufdatum'))
    fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))
    expect(screen.getByText('Schäden konnten nicht geladen werden')).toBeInTheDocument()
    expect(handOverMutate).not.toHaveBeenCalled()
  })

  it('WHEN Schadensauftrag anlegen is chosen THEN an order for the loaner vehicle with the damage notes is created', async () => {
    returnMutate.mockResolvedValue({ id: 'booking-handed', loanerVehicleId: 'loaner-1', customerId: 'cust-1', newDamageCount: 1 })
    createOrderMutate.mockResolvedValue({ id: 'order-77' })
    openReturnDialog()
    fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '1100' } })
    fireEvent.click(screen.getByRole('radio', { name: '⅝' }))
    addNewDamage('Hinten rechts', 'Kratzer Stoßstange')
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))

    const followUp = await screen.findByTestId('loaner-damage-followup')
    const create = within(followUp).getByRole('button', { name: 'Schadensauftrag anlegen' })
    expect(create).toBeDisabled()
    expect(within(followUp).getByTestId('disabled-reason')).toHaveTextContent('Kostenträger wählen')
    fireEvent.click(within(followUp).getByRole('radio', { name: 'Versicherung' }))
    fireEvent.click(create)
    await waitFor(() =>
      expect(createOrderMutate).toHaveBeenCalledWith({
        vehicleId: 'veh-1',
        customerId: 'cust-1',
        odometer: 1100,
        fuelLevel: 63,
        reportedIssue: 'Kostenträger: Versicherung\nHinten rechts: Kratzer Stoßstange',
      }),
    )
    await waitFor(() =>
      expect(linkDamageOrderMutate).toHaveBeenCalledWith({
        id: 'loaner-1',
        data: { bookingId: 'booking-handed', orderId: 'order-77', costBearer: 'INSURANCE' },
      }),
    )
  })

  it('WHEN a known damage is marked repaired and confirmed THEN it is saved as repaired', async () => {
    mockKnownDamages([
      { id: 'd-1', loanerVehicleId: 'loaner-1', zone: 'REAR_RIGHT', note: 'Kratzer', hasPhoto: false, createdAt: '2026-12-01T08:00:00.000Z' },
    ])
    openReturnDialog()
    render(<EntityActionConfirmHost />)
    fireEvent.click(screen.getByRole('button', { name: 'Repariert' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Bestätigen' }))
    await waitFor(() =>
      expect(repairDamagesMutate).toHaveBeenCalledWith({ id: 'loaner-1', data: { damageIds: ['d-1'], release: false } }),
    )
  })

  it('WHEN an open order occupies an available car THEN the fleet names the order instead of "Verfügbar"', () => {
    vi.mocked(loanerApi.useLoanerFleet).mockReturnValue({
      data: { data: [{ ...mockFleetVehicle, openOrderNumber: 'WA-77' }] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerFleet>)
    renderPage('/workshop/loaner-vehicles')
    expect(screen.getAllByText('Auftrag WA-77').length).toBeGreaterThan(0)
    expect(screen.queryByText('Verfügbar')).not.toBeInTheDocument()
  })

  it('WHEN a damage has no position or description THEN it is rejected without adding', () => {
    openReturnDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Schaden hinzufügen' }))
    expect(screen.getByText('Position wählen')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Dach' }))
    fireEvent.click(screen.getByRole('button', { name: 'Schaden hinzufügen' }))
    expect(screen.getByText('Beschreibung eingeben')).toBeInTheDocument()
    expect(screen.queryByTestId('loaner-damage-drafts')).not.toBeInTheDocument()
  })

  describe('hand-over odometer plausibility (AUT-2012)', () => {
    function mockLastOdometer(odometer: number | null, recordedAt: string | null = '2026-12-06T10:00:00.000Z') {
      vi.mocked(loanerApi.useLoanerLastOdometer).mockReturnValue({
        data: { odometer, recordedAt },
      } as unknown as ReturnType<typeof loanerApi.useLoanerLastOdometer>)
    }

    function openHandOver() {
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: 'Übergabe' }))
      fireEvent.click(screen.getByRole('radio', { name: '¾' }))
      fireEvent.click(screen.getByLabelText('Führerschein geprüft'))
      fireEvent.click(screen.getByLabelText('Ohne Ablaufdatum'))
    }

    it('WHEN the hand-over opens THEN the last reading is shown and prefilled', () => {
      mockLastOdometer(18712)
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: 'Übergabe' }))
      expect(screen.getByTestId('handover-odometer-last')).toHaveTextContent(/Zuletzt 18\.712 km am/)
      expect(screen.getByLabelText('Kilometerstand')).toHaveValue('18.712')
    })

    it('WHEN the reading is below the last one THEN it is rejected and nothing is sent', () => {
      mockLastOdometer(18712)
      openHandOver()
      fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '1871' } })
      fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))
      expect(screen.getByText('Kleiner als der letzte Stand')).toBeInTheDocument()
      expect(handOverMutate).not.toHaveBeenCalled()
    })

    it('WHEN the reading jumps over 1000 km THEN it needs a confirmation that is sent along', async () => {
      mockLastOdometer(18712)
      openHandOver()
      fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '19713' } })
      fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))
      expect(screen.getByText('Sprung über 1.000 km: bitte bestätigen')).toBeInTheDocument()
      expect(handOverMutate).not.toHaveBeenCalled()

      fireEvent.click(screen.getByLabelText(/Über 1\.000 km mehr als zuletzt/))
      fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))
      await waitFor(() => {
        expect(handOverMutate).toHaveBeenCalledWith({
          id: 'booking-reserved',
          data: expect.objectContaining({ odometerOut: 19713, confirmOdometerJump: true }),
        })
      })
    })

    function typeKm(value: string) {
      const field = screen.getByLabelText('Kilometerstand')
      fireEvent.change(field, { target: { value } })
      fireEvent.blur(field)
      return field
    }

    it.each(['125.000', '125 000', '125000'])('AUT-3979: WHEN "%s" is handed over THEN 125000 is saved and shown grouped', async (raw) => {
      mockLastOdometer(null, null)
      openHandOver()
      expect(typeKm(raw)).toHaveValue('125.000')
      fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))
      await waitFor(() => {
        expect(handOverMutate).toHaveBeenCalledWith({
          id: 'booking-reserved',
          data: expect.objectContaining({ odometerOut: 125000 }),
        })
      })
    })

    it.each(['125,5', 'abc'])('AUT-3979: WHEN "%s" is entered THEN a field hint shows and nothing is sent', (raw) => {
      mockLastOdometer(null, null)
      openHandOver()
      const field = typeKm(raw)
      fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))
      expect(screen.getByText('Kilometerstand ungültig')).toBeInTheDocument()
      expect(field).toHaveValue(raw)
      expect(field).toHaveAttribute('inputmode', 'numeric')
      expect(handOverMutate).not.toHaveBeenCalled()
    })

    it('AUT-3979: WHEN a confirmed jump is regrouped on blur THEN the confirmation stays', () => {
      mockLastOdometer(18712)
      openHandOver()
      const field = screen.getByLabelText('Kilometerstand')
      fireEvent.change(field, { target: { value: '19713' } })
      fireEvent.click(screen.getByLabelText(/Über 1\.000 km mehr als zuletzt/))
      fireEvent.blur(field)
      expect(field).toHaveValue('19.713')
      expect(screen.getByLabelText(/Über 1\.000 km mehr als zuletzt/)).toBeChecked()
    })

    it('WHEN the vehicle has no known reading THEN the field starts empty without hint', () => {
      mockLastOdometer(null, null)
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: 'Übergabe' }))
      expect(screen.getByLabelText('Kilometerstand')).toHaveValue('')
      expect(screen.queryByTestId('handover-odometer-last')).not.toBeInTheDocument()
    })
  })

  it('WHEN hand-over is empty THEN km, fuel, licence and validity errors are reported together', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Übergabe' }))
    fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))
    expect(screen.getAllByRole('alert')).toHaveLength(4)
  })

  it('WHEN the return dialog opens THEN the hand-over fuel is preselected and sent unchanged', async () => {
    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [{ ...handedOverBooking, fuelOut: 75 }] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe' }))
    expect(screen.getAllByRole('radio')).toHaveLength(9)
    expect(screen.getByRole('radio', { name: '¾' })).toBeChecked()

    fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '1100' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))

    await waitFor(() => {
      expect(returnMutate).toHaveBeenCalledWith({
        id: 'booking-handed',
        data: expect.objectContaining({ odometerIn: 1100, fuelIn: 75 }),
      })
    })
  })

  it('submits return with odometer and fuel payload', async () => {
    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [handedOverBooking] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)

    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe' }))
    fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '2100' } })
    fireEvent.click(screen.getByRole('radio', { name: '⅝' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))

    await waitFor(() => {
      expect(returnMutate).toHaveBeenCalledWith({
        id: 'booking-handed',
        data: expect.objectContaining({
          odometerIn: 2100,
          fuelIn: 63,
        }),
      })
    })
  })

  it('AUT-3979: WHEN "125.000" is entered at return THEN 125000 is sent', async () => {
    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [handedOverBooking] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe' }))
    fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '125.000' } })
    // Implausible for 3 days, so the dialog asks first (AUT-3978); it reads the dot as thousands too.
    fireEvent.click(screen.getByRole('checkbox', { name: /124\.000 km in 3 Tagen/ }))
    fireEvent.click(screen.getByRole('radio', { name: '⅝' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))

    await waitFor(() => {
      expect(returnMutate).toHaveBeenCalledWith({
        id: 'booking-handed',
        data: expect.objectContaining({ odometerIn: 125000, confirmOdometerJump: true }),
      })
    })
  })

  it('AUT-2522: WHEN the page loads THEN each vehicle shows once, in the table, with no second availability list', () => {
    renderPage('/workshop/loaner-vehicles')
    expect(screen.queryByTestId('availability-row-loaner-1')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Verfügbarkeit')).not.toBeInTheDocument()
    expect(screen.getAllByText('Golf Ersatz')).toHaveLength(1)
  })

  describe('free vehicle search, status filter and week view (AUT-3983)', () => {
    const busyVehicle = { ...mockFleetVehicle, id: 'loaner-2', displayName: 'Polo Ersatz' }
    const fleetNames = () =>
      within(screen.getByRole('table'))
        .getAllByText(/Ersatz$/)
        .map((node) => node.textContent)

    function mockTwoVehicles(data: unknown = undefined, extra: Record<string, unknown> = {}) {
      vi.mocked(loanerApi.useLoanerFleet).mockReturnValue({
        data: { data: [busyVehicle, mockFleetVehicle] },
        isLoading: false,
      } as unknown as ReturnType<typeof loanerApi.useLoanerFleet>)
      vi.mocked(loanerApi.useLoanerAvailability).mockReturnValue({
        data: data ?? {
          data: [
            { vehicle: busyVehicle, available: false },
            { vehicle: mockFleetVehicle, available: true },
          ],
        },
        isLoading: false,
        isError: false,
        ...extra,
      } as unknown as ReturnType<typeof loanerApi.useLoanerAvailability>)
      vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
        data: { data: [] },
        isLoading: false,
      } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
    }

    it('WHEN Morgen is picked THEN free vehicles come first with "Buchen" and the dialog takes the period', async () => {
      mockTwoVehicles()
      renderPage('/workshop/loaner-vehicles')
      expect(screen.queryByRole('button', { name: 'Golf Ersatz buchen' })).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('radio', { name: 'Morgen' }))

      expect(fleetNames()).toEqual(['Golf Ersatz', 'Polo Ersatz'])
      expect(screen.queryByRole('button', { name: 'Polo Ersatz buchen' })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Golf Ersatz buchen' }))
      const dialog = screen.getByRole('dialog')
      expect((within(dialog).getByLabelText('Geplant von') as HTMLInputElement).value).toBe(
        (screen.getByLabelText('Frei von') as HTMLInputElement).value,
      )
      expect((within(dialog).getByLabelText('Geplant bis') as HTMLInputElement).value).toMatch(/T18:00$/)
    })

    it('WHEN the end is not after the start THEN an error shows and nothing is offered', () => {
      mockTwoVehicles()
      renderPage('/workshop/loaner-vehicles')
      fireEvent.change(screen.getByLabelText('Frei von'), { target: { value: '2030-06-12T08:00' } })
      fireEvent.change(screen.getByLabelText('bis'), { target: { value: '2030-06-11T08:00' } })
      expect(screen.getByRole('alert')).toHaveTextContent('Ende muss nach dem Beginn liegen.')
      expect(screen.queryByRole('button', { name: 'Golf Ersatz buchen' })).not.toBeInTheDocument()
    })

    it('WHEN availability cannot be loaded THEN an error shows and the fleet stays listed', () => {
      mockTwoVehicles(null, { data: undefined, isError: true })
      renderPage('/workshop/loaner-vehicles')
      fireEvent.click(screen.getByRole('radio', { name: 'Heute' }))
      expect(screen.getByRole('alert')).toHaveTextContent('Verfügbarkeit konnte nicht geladen werden.')
      expect(fleetNames()).toEqual(['Polo Ersatz', 'Golf Ersatz'])
    })

    it('WHEN the URL names a status THEN only those vehicles show, and an empty result says so', async () => {
      mockTwoVehicles()
      renderPage('/workshop/loaner-vehicles?state=workshop')
      expect(screen.getByRole('radio', { name: 'In Werkstatt' })).toBeChecked()
      expect(screen.getByText('Keine Fahrzeuge für diesen Filter.')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('radio', { name: 'In Werkstatt' }))
      await waitFor(() => expect(fleetNames()).toEqual(['Polo Ersatz', 'Golf Ersatz']))
    })

    it('WHEN a free day is clicked in the week view THEN the booking opens for that vehicle and day', async () => {
      mockTwoVehicles()
      renderPage('/workshop/loaner-vehicles')
      fireEvent.click(screen.getByRole('radio', { name: 'Woche' }))
      expect(screen.queryByRole('table')).not.toBeInTheDocument()
      const gaps = within(screen.getByTestId('loaner-week-row-loaner-1')).getAllByRole('button')
      fireEvent.click(gaps[gaps.length - 1])
      const dialog = screen.getByRole('dialog')
      expect(await within(dialog).findByTestId('booking-vehicle')).toHaveTextContent('W-LOAN 1')
      expect((within(dialog).getByLabelText('Geplant von') as HTMLInputElement).value).toMatch(/T08:00$/)
      expect((within(dialog).getByLabelText('Geplant bis') as HTMLInputElement).value).toMatch(/T18:00$/)
    })

    it('WHEN an open order covers a day THEN the week view names it and offers no booking that day (AUT-3996)', () => {
      mockTwoVehicles()
      const inTwoDays = (hour: number) => {
        const date = new Date()
        date.setDate(date.getDate() + 2)
        date.setHours(hour, 0, 0, 0)
        return date.toISOString()
      }
      vi.mocked(loanerApi.useLoanerFleet).mockReturnValue({
        data: {
          data: [{ ...mockFleetVehicle, openOrderPeriods: [{ orderNumber: 'WA-9', from: inTwoDays(9), to: inTwoDays(11) }] }],
        },
        isLoading: false,
      } as unknown as ReturnType<typeof loanerApi.useLoanerFleet>)
      renderPage('/workshop/loaner-vehicles')
      fireEvent.click(screen.getByRole('radio', { name: 'Woche' }))
      const row = within(screen.getByTestId(`loaner-week-row-${mockFleetVehicle.id}`))
      expect(row.getByText('Auftrag WA-9')).toBeInTheDocument()
      const columns = row.getAllByRole('button').map((button) => button.parentElement!.style.gridColumnStart)
      // Day three of the week is the order's day; the days around it stay bookable.
      expect(columns).not.toContain('3')
      expect(columns).toEqual(expect.arrayContaining(['2', '4']))
    })

    describe.each([
      { name: 'failed', isError: true, role: 'alert', text: 'Buchungen konnten nicht geladen werden.' },
      { name: 'pending', isError: false, role: 'paragraph', text: 'Lädt…' },
    ])('bookings $name', ({ isError, role, text }) => {
      beforeEach(() => {
        mockTwoVehicles()
        vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
          data: undefined,
          isLoading: !isError,
          isError,
        } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
      })
      const message = () => screen.getAllByRole(role).find((node) => node.textContent === text)

      it('WHEN the week view is open THEN no day is offered as free', () => {
        renderPage('/workshop/loaner-vehicles')
        fireEvent.click(screen.getByRole('radio', { name: 'Woche' }))
        expect(message()).toBeDefined()
        expect(within(screen.getByTestId('loaner-week-view')).queryAllByRole('button')).toHaveLength(0)
      })

      it.each(['free', 'loaned', 'overdue'])('WHEN the URL filters %s THEN no list and no "no vehicles" answer shows', (state) => {
        renderPage(`/workshop/loaner-vehicles?state=${state}`)
        expect(message()).toBeDefined()
        expect(screen.queryByRole('table')).not.toBeInTheDocument()
        expect(screen.queryByText('Golf Ersatz')).not.toBeInTheDocument()
        expect(screen.queryByText('Keine Fahrzeuge für diesen Filter.')).not.toBeInTheDocument()
      })
    })

    it.each([
      { name: 'loads', extra: { data: undefined, isLoading: true }, text: 'Lädt…' },
      { name: 'fails', extra: { data: undefined, isError: true }, text: 'Verfügbarkeit konnte nicht geladen werden.' },
    ])('WHEN "Frei" is filtered and availability $name THEN it does not say there are no vehicles', ({ extra, text }) => {
      mockTwoVehicles(null, extra)
      renderPage('/workshop/loaner-vehicles?state=free')
      fireEvent.click(screen.getByRole('radio', { name: 'Morgen' }))
      expect(screen.getByText(text)).toBeInTheDocument()
      expect(screen.queryByRole('table')).not.toBeInTheDocument()
      expect(screen.queryByText('Keine Fahrzeuge für diesen Filter.')).not.toBeInTheDocument()
    })

    it('WHEN the role cannot book THEN neither "Buchen" nor free days are offered', () => {
      accessRole.current = 'TECH'
      mockTwoVehicles()
      renderPage('/workshop/loaner-vehicles')
      fireEvent.click(screen.getByRole('radio', { name: 'Morgen' }))
      expect(screen.queryByRole('button', { name: 'Golf Ersatz buchen' })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('radio', { name: 'Woche' }))
      expect(within(screen.getByTestId('loaner-week-view')).queryAllByRole('button')).toHaveLength(0)
    })
  })

  it('WHEN the booking opens THEN the dialog names vehicle and plate and shows the vehicle is free', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Buchung' }))
    expect(await screen.findByTestId('booking-vehicle')).toHaveTextContent('2021 VW Golf · W-LOAN 1')
    expect(screen.getByTestId('booking-vehicle-status')).toHaveTextContent('Frei')
    expect(screen.getByRole('button', { name: 'Buchung anlegen' })).toBeEnabled()
  })

  it('WHEN the vehicle is booked in the period THEN the dialog says so before sending and switches to a free one', async () => {
    const other = { ...mockFleetVehicle, id: 'loaner-2', displayName: 'Polo Ersatz', vehicle: { ...mockFleetVehicle.vehicle, id: 'veh-2', model: 'Polo', plate: 'W-LOAN 2' } }
    vi.mocked(loanerApi.useLoanerFleet).mockReturnValue({
      data: { data: [mockFleetVehicle, other] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerFleet>)
    vi.mocked(loanerApi.useLoanerAvailability).mockReturnValue({
      data: {
        from: '2026-10-11T07:00:00.000Z',
        to: '2026-10-11T16:00:00.000Z',
        asOf: '2026-10-05T10:00:00.000Z',
        data: [
          { vehicle: mockFleetVehicle, available: false },
          { vehicle: other, available: true },
        ],
      },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerAvailability>)
    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [{ ...reservedBooking, plannedFrom: '2026-10-11T06:00:00.000Z', plannedTo: '2026-10-11T17:00:00.000Z' }] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
    renderPage()
    fireEvent.click(screen.getAllByRole('button', { name: 'Buchung' })[0])
    fireEvent.click(await screen.findByTestId('customer-search'))

    expect(screen.getByTestId('booking-vehicle-status')).toHaveTextContent(/Belegt: Kunde/)
    expect(screen.getByRole('button', { name: 'Buchung anlegen' })).toBeDisabled()

    fireEvent.click(screen.getByRole('radio', { name: /Auf 2021 VW Polo/ }))
    expect(screen.getByTestId('booking-vehicle')).toHaveTextContent('W-LOAN 2')
    fireEvent.click(screen.getByRole('button', { name: 'Buchung anlegen' }))
    await waitFor(() => {
      expect(createBookingMutate).toHaveBeenCalledWith(expect.objectContaining({ loanerVehicleId: 'loaner-2', customerId: 'cust-1' }))
    })
  })

  it('WHEN no other vehicle is free THEN the dialog says so and keeps saving disabled', async () => {
    vi.mocked(loanerApi.useLoanerAvailability).mockReturnValue({
      data: {
        from: '2026-10-11T07:00:00.000Z',
        to: '2026-10-11T16:00:00.000Z',
        asOf: '2026-10-05T10:00:00.000Z',
        data: [{ vehicle: mockFleetVehicle, available: false }],
      },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerAvailability>)
    renderPage()
    fireEvent.click(screen.getAllByRole('button', { name: 'Buchung' })[0])
    expect(await screen.findByText('Kein Wagen frei in diesem Zeitraum')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Buchung anlegen' })).toBeDisabled()
  })

  function openReturnDialog() {
    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [handedOverBooking] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe' }))
    fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '2100' } })
    fireEvent.click(screen.getByRole('radio', { name: '¼' }))
  }

  it('WHEN a loaner is returned THEN the cost proposal by actual duration is sent', async () => {
    openReturnDialog()

    const breakdown = screen.getByTestId('loaner-cost-breakdown')
    expect(breakdown).toHaveTextContent('3 / 2')
    expect(breakdown).toHaveTextContent('80 % → 25 %')
    expect(screen.getByLabelText('Betrag (€) inkl. USt')).toHaveValue('117,00')
    expect(screen.queryByLabelText('Grund')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))

    await waitFor(() => {
      expect(returnMutate).toHaveBeenCalledWith({
        id: 'booking-handed',
        data: expect.objectContaining({ costBearer: 'CUSTOMER' }),
      })
    })
    expect(returnMutate.mock.calls[0][0].data.feeCents).toBeUndefined()
  })

  it('WHEN the server rejects the return km THEN the German error with thousand dot shows at the field', async () => {
    returnMutate.mockRejectedValue({ status: 400, data: { code: 'LOANER_ODOMETER_IN_INVALID', params: { minOdometer: '15000' } } })
    openReturnDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))

    const alert = await screen.findByText(/mindestens 15\.000 sein/)
    expect(alert).toHaveAttribute('id', 'return-odometer-error')
    expect(screen.getByLabelText('Kilometerstand')).toHaveAttribute('aria-invalid', 'true')
  })

  it('WHEN the return amount is 1.250 THEN 1.250,00 EUR is sent, and a malformed amount is flagged at the field', async () => {
    openReturnDialog()
    const amount = screen.getByLabelText('Betrag (€) inkl. USt')
    fireEvent.change(amount, { target: { value: '1.2.50' } })
    expect(screen.getByRole('alert', { name: '' })).toHaveTextContent('Ungültiger Kostenbetrag')
    expect(amount).toHaveAttribute('aria-invalid', 'true')

    fireEvent.change(amount, { target: { value: '1.250' } })
    fireEvent.change(screen.getByLabelText('Grund'), { target: { value: 'Pauschale' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))
    await waitFor(() => expect(returnMutate).toHaveBeenCalled())
    expect(returnMutate.mock.calls[0][0].data.feeCents).toBe(125000)
  })

  it('WHEN the return amount is cleared and saved THEN an error is shown and nothing is sent', () => {
    openReturnDialog()
    fireEvent.change(screen.getByLabelText('Betrag (€) inkl. USt'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))
    expect(toast.error).toHaveBeenCalledWith('Ungültiger Kostenbetrag')
    expect(returnMutate).not.toHaveBeenCalled()
  })

  it('WHEN the daily rate is 1.250 THEN 125000 cents are saved, and a malformed rate is flagged at the field', async () => {
    vi.mocked(loanerApi.useLoanerFleet).mockReturnValue({
      data: { data: [{ ...mockFleetVehicle, dailyRateCents: 3900 }] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerFleet>)
    renderPage()
    const input = screen.getByLabelText('Tagessatz inkl. USt')
    fireEvent.change(input, { target: { value: '12,3,4' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(await screen.findByText('Ungültiger Tagessatz')).toHaveAttribute('id', 'loaner-daily-rate-error')
    expect(updateVehicleMutate).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '1.250' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(updateVehicleMutate).toHaveBeenCalledWith({ id: 'loaner-1', data: { dailyRateCents: 125000 } })
    })
  })

  it('WHEN the return dialog opens THEN hand-over values and live differences show before saving', () => {
    openReturnDialog()

    const summary = screen.getByTestId('loaner-handover-summary')
    expect(summary).toHaveTextContent('1.000 km · 80 % · keine Schäden')
    fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '1262' } })
    fireEvent.click(screen.getByRole('radio', { name: '¼' }))
    fireEvent.change(screen.getByLabelText('Schäden / Notizen (Rückgabe)'), { target: { value: 'Kratzer' } })

    expect(screen.getByTestId('loaner-return-diff')).toHaveTextContent('Gefahren: 262 km')
    expect(screen.getByTestId('loaner-return-diff')).toHaveTextContent('Verspätung: 1 Tag(e)')
    expect(screen.getByText('Tank 55 % weniger')).toBeInTheDocument()
    expect(screen.getByText('Neuer Schaden: Text weicht von der Ausgabe ab')).toBeInTheDocument()
  })

  it('WHEN km is below the hand-over value THEN the field rejects it without a request', () => {
    openReturnDialog()

    fireEvent.change(screen.getByLabelText('Kilometerstand'), { target: { value: '900' } })
    fireEvent.click(screen.getByRole('radio', { name: '⅝' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))

    expect(screen.getByText('Kleiner als der Stand bei Ausgabe')).toBeInTheDocument()
    expect(returnMutate).not.toHaveBeenCalled()
  })

  it('WHEN the cost is set to 0 THEN a reason is required before saving', async () => {
    const { toast } = await import('sonner')
    openReturnDialog()

    fireEvent.change(screen.getByLabelText('Betrag (€) inkl. USt'), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))
    expect(toast.error).toHaveBeenCalledWith('Grund für abweichende Kosten angeben')
    expect(returnMutate).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Grund'), { target: { value: 'Kulanz' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rückgabe speichern' }))
    await waitFor(() => {
      expect(returnMutate).toHaveBeenCalledWith({
        id: 'booking-handed',
        data: expect.objectContaining({ feeCents: 0, feeReason: 'Kulanz' }),
      })
    })
  })

  it('WHEN split invoicing is off THEN goodwill and manufacturer are not offered', () => {
    vi.mocked(loanerApi.useLoanerReturnCostPreview).mockReturnValue({
      data: { ...returnCostPreview, splitInvoicingEnabled: false },
    } as unknown as ReturnType<typeof loanerApi.useLoanerReturnCostPreview>)
    openReturnDialog()
    // AUT-2522: a single choice is plain text, so "Kunde" shows once (no select with the same value).
    expect(screen.queryByRole('combobox', { name: 'Kostenträger' })).not.toBeInTheDocument()
    expect(screen.getAllByText('Kunde').filter((node) => node.closest('#return-cost-bearer'))).toHaveLength(1)
    expect(screen.queryByText(/Kulanz/)).not.toBeInTheDocument()
  })

  it('WHEN the cost preview fails THEN saving is blocked with a message', () => {
    vi.mocked(loanerApi.useLoanerReturnCostPreview).mockReturnValue({
      data: undefined,
      isError: true,
    } as unknown as ReturnType<typeof loanerApi.useLoanerReturnCostPreview>)
    openReturnDialog()
    expect(screen.getByText('Kosten konnten nicht berechnet werden.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rückgabe speichern' })).toBeDisabled()
  })

  it('WHEN no order is linked THEN the dialog says where the cost goes', () => {
    vi.mocked(loanerApi.useLoanerReturnCostPreview).mockReturnValue({
      data: { ...returnCostPreview, workshopOrderId: null },
    } as unknown as ReturnType<typeof loanerApi.useLoanerReturnCostPreview>)
    openReturnDialog()
    expect(screen.getByText('Kein Auftrag: Betrag kommt auf „Noch zu verrechnen“.')).toBeInTheDocument()
  })

  it('WHEN a vehicle is selected THEN the daily rate is visible and can be saved', async () => {
    vi.mocked(loanerApi.useLoanerFleet).mockReturnValue({
      data: { data: [{ ...mockFleetVehicle, dailyRateCents: 3900 }] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerFleet>)
    renderPage()

    expect(screen.getAllByText(/39,00/).length).toBeGreaterThan(0)
    const input = screen.getByLabelText('Tagessatz inkl. USt')
    expect(input).toHaveValue('39,00')
    fireEvent.change(input, { target: { value: '45' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => {
      expect(updateVehicleMutate).toHaveBeenCalledWith({ id: 'loaner-1', data: { dailyRateCents: 4500 } })
    })
  })

  it('WHEN the role has no loaner write permission THEN booking, add vehicle and daily rate are not offered', () => {
    accessRole.current = 'TECH'
    vi.mocked(loanerApi.useLoanerFleet).mockReturnValue({
      data: { data: [{ ...mockFleetVehicle, dailyRateCents: 3900 }] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerFleet>)
    renderPage()

    expect(screen.queryByLabelText('Tagessatz inkl. USt')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Buchung' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ersatzfahrzeug' })).not.toBeInTheDocument()
  })

  it('rejects a return date before the start and offers order end as quick pick', async () => {
    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [{ ...handedOverBooking, workshopOrderId: 'order-1' }] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: { scheduledEndAt: '2026-10-14T15:00:00.000Z' },
    } as unknown as ReturnType<typeof workshopApi.useWorkshopOrder>)

    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Verlängern' }))
    fireEvent.click(screen.getByRole('button', { name: 'Bis Auftragsende' }))
    expect(screen.getByLabelText('Neues Rückgabedatum')).toHaveValue(
      toLocalInput('2026-10-14T15:00:00.000Z'),
    )

    fireEvent.change(screen.getByLabelText('Neues Rückgabedatum'), { target: { value: '2026-10-01T08:00' } })
    // An earlier date is named as such (AUT-4002).
    fireEvent.click(screen.getByRole('button', { name: 'Vorverlegen' }))

    expect(extendMutate).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Rückgabe muss nach dem Start liegen')
  })

  it('WHEN a reservation gets an earlier end THEN the save is named as moved earlier (AUT-4002)', async () => {
    const booking = { ...reservedBooking, plannedFrom: fromNowOnTheMinute(1), plannedTo: fromNowOnTheMinute(5) }
    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [booking] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))
    fireEvent.change(screen.getByLabelText('Geplant bis'), { target: { value: toLocalInput(fromNowOnTheMinute(3)) } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Rückgabetermin vorverlegt'))
  })

  it('WHEN a reservation is made unusually long THEN "Trotzdem speichern" sends the confirmation (AUT-4002)', async () => {
    const booking = { ...reservedBooking, plannedFrom: fromNowOnTheMinute(1), plannedTo: fromNowOnTheMinute(5) }
    vi.mocked(loanerApi.useLoanerBookings).mockReturnValue({
      data: { data: [booking] },
      isLoading: false,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookings>)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))
    fireEvent.change(screen.getByLabelText('Geplant bis'), { target: { value: toLocalInput(fromNowOnTheMinute(40)) } })
    fireEvent.click(screen.getByRole('button', { name: 'Trotzdem speichern' }))

    await waitFor(() =>
      expect(updateBookingMutate).toHaveBeenCalledWith({
        id: 'booking-reserved',
        data: { plannedTo: fromNowOnTheMinute(40), confirmLongPeriod: true },
      }),
    )
  })

  it('WHEN LoanerVehiclesPage renders THEN no subtitle sits under the page title', () => {
    renderPage()
    expect(screen.queryByText('Flotte verwalten, Buchungen planen und Übergabe/Rückgabe dokumentieren.')).not.toBeInTheDocument()
  })

  it('WHEN the booking dialog opens without a customer THEN no order list is requested', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Buchung' }))

    expect(vi.mocked(workshopApi.useWorkshopOrders)).toHaveBeenLastCalledWith(undefined, { enabled: false })
    fireEvent.click(screen.getByTestId('customer-search'))
    expect(vi.mocked(workshopApi.useWorkshopOrders)).toHaveBeenLastCalledWith(
      expect.objectContaining({ filters: [{ field: 'customer_id', value: 'cust-1' }] }),
      { enabled: true },
    )
  })

  it('WHEN the page opens THEN only the current bookings load and older ones wait for the click', () => {
    renderPage()

    expect(vi.mocked(loanerApi.useLoanerBookingHistory)).toHaveBeenLastCalledWith('loaner-1', { enabled: false })
    fireEvent.click(screen.getByRole('button', { name: 'Weitere laden' }))
    expect(vi.mocked(loanerApi.useLoanerBookingHistory)).toHaveBeenLastCalledWith('loaner-1', { enabled: true })
  })

  it('WHEN older bookings are loaded THEN the history shows and "Weitere laden" pages on', () => {
    const fetchNextPage = vi.fn()
    const returned = { ...reservedBooking, id: 'booking-old', status: 'RETURNED' as const, notes: 'Alt-Buchung' }
    vi.mocked(loanerApi.useLoanerBookingHistory).mockReturnValue({
      data: { pages: [{ data: [reservedBooking, returned], nextCursor: 'c1' }] },
      isFetching: false,
      isError: false,
      hasNextPage: true,
      fetchNextPage,
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookingHistory>)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Weitere laden' }))
    expect(screen.getByText('Alt-Buchung')).toBeInTheDocument()
    expect(fetchNextPage).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Weitere laden' }))
    expect(fetchNextPage).toHaveBeenCalledTimes(1)
  })

  it('WHEN loading older bookings fails THEN an error is shown', () => {
    vi.mocked(loanerApi.useLoanerBookingHistory).mockReturnValue({
      data: undefined,
      isFetching: false,
      isError: true,
      hasNextPage: false,
      fetchNextPage: vi.fn(),
    } as unknown as ReturnType<typeof loanerApi.useLoanerBookingHistory>)
    renderPage()

    expect(screen.getByRole('alert')).toHaveTextContent('Ältere Buchungen konnten nicht geladen werden.')
  })

  describe('due dates (AUT-3997)', () => {
    const day = (offset: number) => loanerDay(new Date(Date.now() + offset * 86_400_000)) as string
    const expired = { dueMonth: '2024-01', latestValidUntil: '2024-05-31' }

    function mockFleet(extra: Record<string, unknown>) {
      const vehicle = { ...mockFleetVehicle, ...extra }
      vi.mocked(loanerApi.useLoanerFleet).mockReturnValue({
        data: { data: [vehicle] },
        isLoading: false,
      } as unknown as ReturnType<typeof loanerApi.useLoanerFleet>)
    }

    it('WHEN the Pickerl expired and the insurance ends soon THEN the list and the reminder show both', async () => {
      mockFleet({ pickerl: expired, insuranceValidUntil: day(10) })
      renderPage('/workshop/loaner-vehicles')
      expect((await screen.findAllByText('Pickerl abgelaufen 01/2024')).length).toBeGreaterThan(0)
      const card = screen.getByTestId('loaner-insurance-card')
      expect(card).toHaveTextContent('Versicherung fällig')
      expect(card).toHaveTextContent('Versicherung bis')
    })

    it('WHEN the insurance has ended THEN the reminder says so', () => {
      mockFleet({ insuranceValidUntil: day(-1) })
      renderPage('/workshop/loaner-vehicles')
      expect(screen.getByTestId('loaner-insurance-card')).toHaveTextContent('Versicherung abgelaufen')
    })

    it('WHEN nothing is due THEN there is no hint and no reminder', () => {
      mockFleet({ pickerl: { dueMonth: day(400).slice(0, 7), latestValidUntil: day(500) }, insuranceValidUntil: day(200) })
      renderPage('/workshop/loaner-vehicles')
      expect(screen.queryByTestId('loaner-insurance-card')).toBeNull()
      expect(screen.queryByText(/Pickerl (fällig|abgelaufen)/)).toBeNull()
    })

    it('WHEN the insurance date is no date THEN nothing is saved', () => {
      render(<LoanerVehicleEditDialog vehicle={mockFleetVehicle as never} onClose={vi.fn()} />)
      fireEvent.change(screen.getByLabelText('Versicherung gültig bis'), { target: { value: '31.02.2030' } })
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      expect(updateVehicleMutate).not.toHaveBeenCalled()
    })

    it('saves the insurance end date from the edit dialog', async () => {
      render(<LoanerVehicleEditDialog vehicle={mockFleetVehicle as never} onClose={vi.fn()} />)
      fireEvent.change(screen.getByLabelText('Versicherung gültig bis'), { target: { value: day(90) } })
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      await waitFor(() => expect(updateVehicleMutate).toHaveBeenCalled())
      expect(updateVehicleMutate.mock.calls[0][0].data.insuranceValidUntil).toBe(day(90))
    })
  })
})
