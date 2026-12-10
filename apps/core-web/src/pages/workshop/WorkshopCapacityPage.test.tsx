import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formattedHours } from '@/test/format-assertions'
import WorkshopCapacityPage from './WorkshopCapacityPage'
import * as workshopApi from '@/api/workshop'
import type { WorkshopCapacityBay, WorkshopCapacityWeek } from '@/api/workshop'
import * as authSessionApi from '@/api/auth-session'
import * as sitesApi from '@/api/sites'
import { deWorkshop } from '@/test/de-workshop'
import { i18n } from '@/lib/i18n'

const cap = deWorkshop.capacity

vi.mock('@/api/workshop')
vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn() }))
vi.mock('@/api/sites', () => ({ useMySites: vi.fn(), useSetActiveSite: vi.fn() }))

const dayDefinitions = [
  { date: '2026-10-12', capacityHours: 9.5, openTime: '07:30', closeTime: '17:00' },
  { date: '2026-10-13', capacityHours: 9.5, openTime: '07:30', closeTime: '17:00' },
  { date: '2026-10-14', capacityHours: 9.5, openTime: '07:30', closeTime: '17:00' },
  { date: '2026-10-15', capacityHours: 9.5, openTime: '07:30', closeTime: '17:00' },
  { date: '2026-10-16', capacityHours: 9.5, openTime: '07:30', closeTime: '17:00' },
  { date: '2026-10-17', capacityHours: 4, openTime: '08:00', closeTime: '12:00' },
  { date: '2026-10-18', capacityHours: 0, openTime: null, closeTime: null },
]

function emptyCell(date: string, capacityHours: number) {
  return {
    date,
    capacityHours,
    bookedHours: 0,
    freeHours: capacityHours,
    isOverbooked: false,
    orders: [],
  }
}

function buildWeek(bays: WorkshopCapacityBay[] = buildBays()): WorkshopCapacityWeek {
  return {
    timezone: 'Europe/Vienna',
    today: '2026-10-13',
    weekStart: '2026-10-12',
    days: dayDefinitions.map((day) => ({
      date: day.date,
      isClosed: day.capacityHours === 0,
      openTime: day.openTime,
      closeTime: day.closeTime,
      capacityHours: day.capacityHours,
      bookedHours: 0,
      holidayName: null,
    })),
    bays,
    unassigned: dayDefinitions.map((day) => emptyCell(day.date, 0)),
    mechanics: [],
    unassignedMechanic: dayDefinitions.map((day) => emptyCell(day.date, 0)),
  }
}

function buildBays(): WorkshopCapacityBay[] {
  const bay1Monday = {
    ...emptyCell('2026-10-12', 9.5),
    bookedHours: 6.5,
    freeHours: 3,
    orders: [
      {
        orderId: 'order-1',
        orderNumber: 'WO-CAP-1',
        status: 'SCHEDULED' as const,
        occupancyKind: 'BOOKING' as const,
        plate: 'W-CAP-1',
        plannedLaborHours: 2.5,
        dayIndex: 1,
        dayCount: 1,
        scheduledStartAt: '2026-10-12T06:00:00.000Z',
        carriedOverFrom: null,
      },
      {
        orderId: 'order-2',
        orderNumber: 'WO-CAP-2',
        status: 'INTAKE' as const,
        occupancyKind: 'BOOKING' as const,
        plate: 'W-CAP-2',
        plannedLaborHours: 4,
        dayIndex: 1,
        dayCount: 1,
        scheduledStartAt: '2026-10-12T08:00:00.000Z',
        carriedOverFrom: null,
      },
    ],
  }
  const bay2Tuesday = {
    ...emptyCell('2026-10-13', 9.5),
    bookedHours: 10,
    freeHours: 0,
    isOverbooked: true,
    orders: [
      {
        orderId: 'order-3',
        orderNumber: 'WO-CAP-3',
        status: 'IN_PROGRESS' as const,
        occupancyKind: 'BOOKING' as const,
        plate: null,
        plannedLaborHours: 10,
        dayIndex: 1,
        dayCount: 1,
        scheduledStartAt: '2026-10-13T06:00:00.000Z',
        carriedOverFrom: null,
      },
    ],
  }
  const bay2Sunday = {
    ...emptyCell('2026-10-18', 0),
    bookedHours: 3,
    isOverbooked: true,
    orders: [
      {
        orderId: 'order-4',
        orderNumber: 'WO-CAP-SUN',
        status: 'SCHEDULED' as const,
        occupancyKind: 'BOOKING' as const,
        plate: 'W-SUN',
        plannedLaborHours: 3,
        dayIndex: 1,
        dayCount: 1,
        scheduledStartAt: '2026-10-18T08:00:00.000Z',
        carriedOverFrom: null,
      },
    ],
  }
  return [
    {
      id: 'bay-1',
      name: 'Bay 1',
      sortOrder: 1,
      isActive: true,
      days: dayDefinitions.map((day) =>
        day.date === '2026-10-12' ? bay1Monday : emptyCell(day.date, day.capacityHours),
      ),
    },
    {
      id: 'bay-2',
      name: 'Bay 2',
      sortOrder: 2,
      isActive: true,
      days: dayDefinitions.map((day) =>
        day.date === '2026-10-13'
          ? bay2Tuesday
          : day.date === '2026-10-18'
            ? bay2Sunday
            : emptyCell(day.date, day.capacityHours),
      ),
    },
  ]
}

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

function LocationProbe() {
  const location = useLocation()
  return <p data-testid="location-search">{location.search}</p>
}

function renderPage(initialEntry = '/workshop/capacity') {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <WorkshopCapacityPage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function mockCapacity(overrides: Partial<ReturnType<typeof workshopApi.useWorkshopCapacityWeek>>) {
  vi.mocked(workshopApi.useWorkshopCapacityWeek).mockReturnValue({
    data: buildWeek(),
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
    ...overrides,
  } as unknown as ReturnType<typeof workshopApi.useWorkshopCapacityWeek>)
}

describe('WorkshopCapacityPage', () => {
  beforeEach(() => {
    vi.mocked(authSessionApi.useAuthSession).mockReturnValue({
      data: { activeSiteId: 'site-main' },
    } as unknown as ReturnType<typeof authSessionApi.useAuthSession>)
    vi.mocked(sitesApi.useMySites).mockReturnValue({
      data: [
        { id: 'site-main', name: 'Main site', code: 'MAIN' },
        { id: 'site-second', name: 'Second site', code: 'SECOND' },
      ],
      isLoading: false,
    } as unknown as ReturnType<typeof sitesApi.useMySites>)
    vi.mocked(sitesApi.useSetActiveSite).mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof sitesApi.useSetActiveSite>)
    mockCapacity({})
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('renders bays as rows and all seven days as columns', () => {
    renderPage()

    expect(screen.getByRole('heading', { name: cap.page.title })).toBeInTheDocument()
    expect(screen.getAllByRole('rowheader').map((header) => header.textContent)).toEqual([
      'Bay 1',
      'Bay 2',
    ])
    expect(screen.getAllByRole('columnheader')).toHaveLength(8)
  })

  it('shows a row for orders without a bay and the day total', () => {
    const week = buildWeek()
    week.days[0].bookedHours = 6.9
    week.unassigned[0] = {
      ...emptyCell('2026-10-12', 0),
      bookedHours: 0.4,
      freeHours: 0,
      orders: [
        {
          orderId: 'order-9',
          orderNumber: 'WO-CAP-9',
          status: 'INTAKE',
          occupancyKind: 'BOOKING',
          plate: 'W-9',
          plannedLaborHours: 0.4,
          scheduledStartAt: '2026-10-12T07:00:00.000Z',
          carriedOverFrom: null,
          dayIndex: 1,
          dayCount: 1,
        },
      ],
    }
    mockCapacity({ data: week })
    renderPage()

    expect(screen.getAllByRole('rowheader').map((header) => header.textContent)).toEqual([
      cap.weekGrid.unassigned,
      'Bay 1',
      'Bay 2',
    ])
    expect(screen.getByRole('link', { name: /WO-CAP-9/ })).toHaveAttribute('href', '/workshop/orders/order-9')
    expect(
      screen.getByText(i18n.t('capacity.weekGrid.dayBooked', { ns: 'workshop', hours: formattedHours(6.9) })),
    ).toBeInTheDocument()
  })

  it('AUT-2136: WHEN a bay is inactive THEN its row stays, marked inaktiv, without free-hours status', () => {
    const [bay1, bay2] = buildBays()
    mockCapacity({ data: buildWeek([{ ...bay1, isActive: false }, bay2]) })
    renderPage()

    expect(screen.getAllByRole('rowheader').map((header) => header.textContent)).toEqual([
      'Bay 1 (inaktiv)',
      'Bay 2',
    ])
    const inactiveRow = screen.getByRole('rowheader', { name: 'Bay 1 (inaktiv)' }).closest('tr')!
    expect(inactiveRow.querySelector('[role="meter"]')).toBeNull()
    expect(inactiveRow).not.toHaveTextContent(/frei/)
  })

  it('hides the unassigned row when every order has a bay', () => {
    renderPage()

    expect(screen.queryByTestId('capacity-unassigned-row')).not.toBeInTheDocument()
  })

  it('shows the free hours per cell and links each order chip to the order', () => {
    renderPage()

    expect(screen.getByText(i18n.t('capacity.cell.free', { ns: 'workshop', hours: '3 h' }))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /WO-CAP-1/ })).toHaveAttribute(
      'href',
      '/workshop/orders/order-1',
    )
  })

  it('shows a multi-day order as a chip with its day marker on every occupied day', () => {
    const bays = buildBays()
    const multiDay = (date: string, dayIndex: number) => ({
      ...emptyCell(date, 9.5),
      bookedHours: 4.67,
      freeHours: 4.83,
      orders: [
        {
          orderId: 'order-multi',
          orderNumber: 'WO-MULTI',
          status: 'IN_PROGRESS' as const,
          occupancyKind: 'BOOKING' as const,
          plate: 'W-MULTI',
          plannedLaborHours: 4.67,
          dayIndex,
          dayCount: 3,
          scheduledStartAt: '2026-10-12T08:00:00.000Z',
          carriedOverFrom: null,
        },
      ],
    })
    bays[1].days = bays[1].days.map((cell, index) =>
      index >= 3 && index <= 5 ? multiDay(cell.date, index - 2) : cell,
    )
    mockCapacity({ data: buildWeek(bays) })
    renderPage()

    const chips = screen.getAllByRole('link', { name: /WO-MULTI/ })
    expect(chips).toHaveLength(3)
    expect(chips[0]).toHaveTextContent(i18n.t('capacity.chip.day', { ns: 'workshop', index: 1, count: 3 }))
    expect(chips[2]).toHaveTextContent(i18n.t('capacity.chip.day', { ns: 'workshop', index: 3, count: 3 }))
    expect(screen.getByRole('link', { name: /WO-CAP-1/ })).not.toHaveTextContent(/\d\/\d/)
  })

  it('highlights cells where planned hours exceed the working day', () => {
    renderPage()

    const overbooked = screen
      .getByText(i18n.t('capacity.cell.overbooked', { ns: 'workshop', hours: formattedHours(0.5) }))
      .closest('[data-overbooked]')
    expect(overbooked).toHaveAttribute('data-overbooked', 'true')
    expect(
      screen.getByText(i18n.t('capacity.cell.free', { ns: 'workshop', hours: '3 h' })).closest('[data-overbooked]'),
    ).toHaveAttribute(
      'data-overbooked',
      'false',
    )
  })

  // Regression: the meter label and value text were hard-coded English on the German page.
  it('announces the booked hours of a cell in German', () => {
    renderPage()

    const meters = screen.getAllByRole('meter', { name: 'Bay 1 gebuchte Stunden' })
    expect(meters.map((meter) => meter.getAttribute('aria-valuetext'))).toContain(
      `${formattedHours(6.5)} von ${formattedHours(9.5)}`,
    )
  })

  it('moves one week at a time from the shown week and returns to the current week', () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: cap.page.nextWeek }))
    expect(workshopApi.useWorkshopCapacityWeek).toHaveBeenLastCalledWith('2026-10-19')

    fireEvent.click(screen.getByRole('button', { name: cap.page.previousWeek }))
    expect(workshopApi.useWorkshopCapacityWeek).toHaveBeenLastCalledWith('2026-10-12')

    fireEvent.click(screen.getByRole('button', { name: cap.page.thisWeek }))
    expect(workshopApi.useWorkshopCapacityWeek).toHaveBeenLastCalledWith(undefined)
  })

  it('marks carried-over orders on today: overdue when scheduled, occupied when on the floor', () => {
    const today = emptyCell('2026-10-13', 9.5)
    mockCapacity({
      data: buildWeek([
        {
          id: 'bay-1',
          name: 'Bay 1',
          sortOrder: 1,
          isActive: true,
          days: dayDefinitions.map((day) =>
            day.date === '2026-10-13'
              ? {
                  ...today,
                  bookedHours: 5,
                  freeHours: 4.5,
                  orders: [
                    {
                      orderId: 'late',
                      orderNumber: 'WO-LATE',
                      status: 'SCHEDULED' as const,
                      occupancyKind: 'BOOKING' as const,
                      plate: 'W-LATE',
                      plannedLaborHours: 2,
                      dayIndex: 1,
                      dayCount: 1,
                      scheduledStartAt: '2026-10-12T06:00:00.000Z',
                      carriedOverFrom: '2026-10-12',
                    },
                    {
                      orderId: 'busy',
                      orderNumber: 'WO-BUSY',
                      status: 'IN_PROGRESS' as const,
                      occupancyKind: 'BOOKING' as const,
                      plate: 'W-BUSY',
                      plannedLaborHours: 3,
                      dayIndex: 1,
                      dayCount: 1,
                      scheduledStartAt: '2026-10-05T06:00:00.000Z',
                      carriedOverFrom: '2026-10-05',
                    },
                  ],
                }
              : emptyCell(day.date, day.capacityHours),
          ),
        },
      ]),
    })
    renderPage()

    expect(screen.getByText('Überfällig seit 12.10.2026')).toBeInTheDocument()
    expect(screen.getByText('Belegt seit 05.10.2026')).toBeInTheDocument()
    expect(screen.getAllByTestId('capacity-chip-carried-over')).toHaveLength(2)
  })

  it('shows no carried-over marker for orders on their planned day', () => {
    renderPage()

    expect(screen.queryByTestId('capacity-chip-carried-over')).not.toBeInTheDocument()
  })

  it('offers a site selector for the sites the user can access', () => {
    renderPage()

    expect(screen.getByRole('combobox', { name: cap.page.switchSite })).toBeInTheDocument()
  })

  it('explains when the active site has no bays yet', () => {
    mockCapacity({ data: buildWeek([]) })
    renderPage()

    expect(screen.getByText(cap.page.noBays)).toBeInTheDocument()
  })

  it('lets the user retry when the week cannot be loaded', () => {
    const refetch = vi.fn()
    mockCapacity({ data: undefined, isError: true, refetch })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: cap.page.tryAgain }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('keeps the date range in step with the week on screen while another week loads', () => {
    mockCapacity({ isPlaceholderData: true })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: cap.page.nextWeek }))

    expect(document.body.textContent).toContain('Mo., 12. Okt. 2026')
    expect(document.body.textContent).not.toContain('Mo., 19. Okt. 2026')
    expect(screen.getByRole('table').closest('[aria-busy]')).toHaveAttribute('aria-busy', 'true')
  })

  it('keeps the overbooked hint behind an info button until opened', () => {
    renderPage()

    expect(screen.queryByText(cap.page.overbookedHint)).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('capacity-overbooked-info'))
    expect(screen.getByText(cap.page.overbookedHint)).toBeInTheDocument()
  })

  describe('mechanic view', () => {
    function mechanicOrder(orderId: string, orderNumber: string, hours: number) {
      return {
        orderId,
        orderNumber,
        status: 'SCHEDULED' as const,
        occupancyKind: 'BOOKING' as const,
        plate: 'W-MECH',
        plannedLaborHours: hours,
        dayIndex: 1,
        dayCount: 1,
        scheduledStartAt: '2026-10-12T06:00:00.000Z',
        carriedOverFrom: null,
      }
    }

    function mechanicWeek() {
      const week = buildWeek()
      week.mechanics = [
        {
          id: 'mech-1',
          name: 'Lukas Hofer',
          days: dayDefinitions.map((day) =>
            day.date === '2026-10-12'
              ? {
                  ...emptyCell(day.date, 8),
                  bookedHours: 6,
                  freeHours: 2,
                  absence: null,
                  orders: [mechanicOrder('order-m1', 'WO-MECH-1', 6)],
                }
              : day.date === '2026-10-13'
                ? { ...emptyCell(day.date, 0), absence: 'LEAVE' as const }
                : { ...emptyCell(day.date, 8), absence: null },
          ),
        },
        {
          id: 'mech-2',
          name: 'Florian Brandl',
          days: dayDefinitions.map((day) => ({ ...emptyCell(day.date, 0), absence: 'LEAVE' as const })),
        },
      ]
      week.unassignedMechanic = week.unassignedMechanic.map((cell) =>
        cell.date === '2026-10-14'
          ? { ...cell, bookedHours: 2, orders: [mechanicOrder('order-m2', 'WO-NOMECH', 2)] }
          : cell,
      )
      return week
    }

    it('keeps the bay view without a view parameter and writes view=mechanic when switched', () => {
      mockCapacity({ data: mechanicWeek() })
      renderPage()

      expect(screen.getByTestId('location-search')).toHaveTextContent('')
      expect(screen.queryByTestId('capacity-mechanic-grid')).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('radio', { name: deWorkshop.board.viewMode.byMechanic }))
      expect(screen.getByTestId('location-search')).toHaveTextContent('?view=mechanic')
      expect(screen.getByTestId('capacity-mechanic-grid')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('radio', { name: deWorkshop.board.viewMode.byBay }))
      expect(screen.getByTestId('location-search')).toHaveTextContent('')
      expect(screen.queryByTestId('capacity-mechanic-grid')).not.toBeInTheDocument()
    })

    it('opens the mechanic view from the URL with one row per mechanic and the row without mechanic last', () => {
      mockCapacity({ data: mechanicWeek() })
      renderPage('/workshop/capacity?view=mechanic')

      expect(screen.getAllByRole('rowheader').map((header) => header.textContent)).toEqual([
        'Lukas Hofer',
        'Florian Brandl',
        cap.weekGrid.unassignedMechanic,
      ])
      expect(screen.getByRole('link', { name: /WO-NOMECH/ })).toHaveAttribute('href', '/workshop/orders/order-m2')
    })

    it('shows booked and available hours and marks leave as grey cell with its reason', () => {
      mockCapacity({ data: mechanicWeek() })
      renderPage('/workshop/capacity?view=mechanic')

      expect(screen.getByText(`${formattedHours(6)} / ${formattedHours(8)}`)).toBeInTheDocument()
      expect(
        screen.getByText(i18n.t('capacity.cell.free', { ns: 'workshop', hours: formattedHours(2) })),
      ).toBeInTheDocument()
      const absent = document.querySelectorAll('[data-absence="LEAVE"]')
      // Lukas on Tuesday plus Florian on all seven days.
      expect(absent).toHaveLength(8)
      expect(absent[0]).toHaveTextContent(cap.cell.absence.LEAVE)
    })

    it('flags orders planned on a day the mechanic is on leave', () => {
      const week = mechanicWeek()
      week.mechanics[1].days[0] = {
        ...week.mechanics[1].days[0],
        bookedHours: 3,
        isOverbooked: true,
        orders: [mechanicOrder('order-m3', 'WO-LEAVE', 3)],
      }
      mockCapacity({ data: week })
      renderPage('/workshop/capacity?view=mechanic')

      const cell = screen.getByText(cap.cell.absenceWithOrders).closest('[data-absence]')
      expect(cell).toHaveAttribute('data-overbooked', 'true')
      expect(screen.getByRole('link', { name: /WO-LEAVE/ })).toBeInTheDocument()
    })

    it('shows an empty state when the week has no mechanics and no orders without mechanic', () => {
      mockCapacity({ data: { ...buildWeek(), bays: [] } })
      renderPage('/workshop/capacity?view=mechanic')

      expect(screen.getByTestId('capacity-no-mechanics')).toHaveTextContent(cap.page.noMechanics)
      expect(screen.queryByText(cap.page.noBays)).not.toBeInTheDocument()
    })
  })
})
