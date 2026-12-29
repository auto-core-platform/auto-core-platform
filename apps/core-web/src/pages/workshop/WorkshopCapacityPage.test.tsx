import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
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
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import deHr from '../../../../../locales/de/hr.json'

const cap = deWorkshop.capacity

vi.mock('@/api/workshop')
vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn() }))
const session = vi.hoisted(() => ({ role: 'ADMIN' as FixtureRole }))
vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
}))
vi.mock('@/api/sites', () => ({ useMySites: vi.fn(), useSetActiveSite: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
const switchSite = vi.fn()

const dayDefinitions = [
  {
    date: '2026-10-12',
    capacityHours: 9.5,
    openTime: '07:30',
    closeTime: '17:00',
  },
  {
    date: '2026-10-13',
    capacityHours: 9.5,
    openTime: '07:30',
    closeTime: '17:00',
  },
  {
    date: '2026-10-14',
    capacityHours: 9.5,
    openTime: '07:30',
    closeTime: '17:00',
  },
  {
    date: '2026-10-15',
    capacityHours: 9.5,
    openTime: '07:30',
    closeTime: '17:00',
  },
  {
    date: '2026-10-16',
    capacityHours: 9.5,
    openTime: '07:30',
    closeTime: '17:00',
  },
  {
    date: '2026-10-17',
    capacityHours: 4,
    openTime: '08:00',
    closeTime: '12:00',
  },
  { date: '2026-10-18', capacityHours: 0, openTime: null, closeTime: null },
]

function emptyCell(date: string, capacityHours: number) {
  return {
    date,
    capacityHours,
    bookedHours: 0,
    freeHours: capacityHours,
    isOverbooked: false,
    overloadHours: 0,
    orders: [],
  }
}

function buildWeek(bays: WorkshopCapacityBay[] = buildBays(), today = '2026-10-12'): WorkshopCapacityWeek {
  return {
    timezone: 'Europe/Vienna',
    today,
    weekStart: '2026-10-12',
    days: dayDefinitions.map((day) => ({
      date: day.date,
      isClosed: day.capacityHours === 0,
      openTime: day.openTime,
      closeTime: day.closeTime,
      capacityHours: day.capacityHours,
      bookedHours: 0,
      availableHours: day.capacityHours * 2,
      freeHours: day.capacityHours * 2,
      utilizationPercent: day.capacityHours > 0 ? 0 : null,
      holidayName: null,
      isOverbooked: false,
      mechanicCount: null,
      presentMechanicCount: null,
      absentMechanicNames: [],
    })),
    totals: {
      availableHours: 95,
      bookedHours: 0,
      freeHours: 95,
      utilizationPercent: 0,
    },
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
        plannedHoursSource: 'POSITIONS' as const,
        dayIndex: 1,
        dayCount: 1,
        scheduledStartAt: '2026-10-12T06:00:00.000Z',
        scheduledEndAt: '2026-10-12T07:00:00.000Z',
        blocksFrom: '2026-10-12T06:00:00.000Z',
        blocksUntil: '2026-10-12T07:00:00.000Z',
        vehicleLabel: 'VW Golf',
        customerName: 'Johanna Huber',
        mechanicName: 'Lukas Hofer',
        taskTitles: ['Kupplung', 'Ölwechsel'],
        carriedOverFrom: null,
      },
      {
        orderId: 'order-2',
        orderNumber: 'WO-CAP-2',
        status: 'INTAKE' as const,
        occupancyKind: 'BOOKING' as const,
        plate: 'W-CAP-2',
        plannedLaborHours: 4,
        plannedHoursSource: 'POSITIONS' as const,
        dayIndex: 1,
        dayCount: 1,
        scheduledStartAt: '2026-10-12T08:00:00.000Z',
        scheduledEndAt: '2026-10-12T09:00:00.000Z',
        blocksFrom: '2026-10-12T08:00:00.000Z',
        blocksUntil: '2026-10-12T09:00:00.000Z',
        vehicleLabel: null,
        customerName: null,
        mechanicName: null,
        taskTitles: [],
        carriedOverFrom: null,
      },
    ],
  }
  const bay2Tuesday = {
    ...emptyCell('2026-10-13', 9.5),
    bookedHours: 10,
    freeHours: 0,
    isOverbooked: true,
    overloadHours: 0.5,
    orders: [
      {
        orderId: 'order-3',
        orderNumber: 'WO-CAP-3',
        status: 'IN_PROGRESS' as const,
        occupancyKind: 'BOOKING' as const,
        plate: null,
        plannedLaborHours: 10,
        plannedHoursSource: 'POSITIONS' as const,
        dayIndex: 1,
        dayCount: 1,
        scheduledStartAt: '2026-10-13T06:00:00.000Z',
        scheduledEndAt: '2026-10-13T07:00:00.000Z',
        blocksFrom: '2026-10-13T06:00:00.000Z',
        blocksUntil: '2026-10-13T07:00:00.000Z',
        vehicleLabel: null,
        customerName: null,
        mechanicName: null,
        taskTitles: [],
        carriedOverFrom: null,
      },
    ],
  }
  const bay2Sunday = {
    ...emptyCell('2026-10-18', 0),
    bookedHours: 3,
    isOverbooked: true,
    overloadHours: 3,
    orders: [
      {
        orderId: 'order-4',
        orderNumber: 'WO-CAP-SUN',
        status: 'SCHEDULED' as const,
        occupancyKind: 'BOOKING' as const,
        plate: 'W-SUN',
        plannedLaborHours: 3,
        plannedHoursSource: 'POSITIONS' as const,
        dayIndex: 1,
        dayCount: 1,
        scheduledStartAt: '2026-10-18T08:00:00.000Z',
        scheduledEndAt: '2026-10-18T09:00:00.000Z',
        blocksFrom: '2026-10-18T08:00:00.000Z',
        blocksUntil: '2026-10-18T09:00:00.000Z',
        vehicleLabel: null,
        customerName: null,
        mechanicName: null,
        taskTitles: [],
        carriedOverFrom: null,
      },
    ],
  }
  return [
    {
      id: 'bay-1',
      name: 'Bay 1',
      kind: 'OTHER' as const,
      sortOrder: 1,
      isActive: true,
      days: dayDefinitions.map((day) =>
        day.date === '2026-10-12' ? bay1Monday : emptyCell(day.date, day.capacityHours),
      ),
    },
    {
      id: 'bay-2',
      name: 'Bay 2',
      kind: 'OTHER' as const,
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
  return <output data-testid="location-search">{location.search}</output>
}

function renderPage(initialEntry = '/workshop/capacity') {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <LocationProbe />
        <WorkshopCapacityPage />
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

function mockHolidays(count: number) {
  vi.mocked(workshopApi.useWorkshopHolidays).mockReturnValue({
    isSuccess: true,
    data: {
      data: Array.from({ length: count }, (_, index) => ({ id: `h-${index}` })),
    },
  } as unknown as ReturnType<typeof workshopApi.useWorkshopHolidays>)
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
    switchSite.mockResolvedValue({})
    vi.mocked(sitesApi.useSetActiveSite).mockImplementation(
      (options) =>
        ({
          mutateAsync: async (siteId: string) => {
            await switchSite(siteId)
            options?.beforeRescope?.()
          },
          isPending: false,
        }) as unknown as ReturnType<typeof sitesApi.useSetActiveSite>,
    )
    mockCapacity({})
    session.role = 'ADMIN'
    mockHolidays(1)
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it.each([
    ['2026-12-07', '2026-12-07'],
    ['2026-12-10', '2026-12-07'],
    ['nonsense', undefined],
    ['2026-13-45', undefined],
  ])('AUT-1908: WHEN ?week=%s is in the URL THEN the week %s is requested', (param, expected) => {
    renderPage(`/workshop/capacity?week=${param}`)

    expect(workshopApi.useWorkshopCapacityWeek).toHaveBeenLastCalledWith(expected, undefined)
  })

  it('AUT-1908: WHEN the next week is clicked THEN ?week= is written and "this week" clears it', () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: cap.page.nextWeek }))
    expect(screen.getByTestId('location-search')).toHaveTextContent('?week=2026-10-19')
    expect(workshopApi.useWorkshopCapacityWeek).toHaveBeenLastCalledWith('2026-10-19', undefined)

    fireEvent.click(screen.getByRole('button', { name: cap.page.thisWeek }))
    expect(screen.getByTestId('location-search')).toBeEmptyDOMElement()
  })

  it("AUT-1908: WHEN a date is typed in the jump field THEN the page jumps to that date's week", () => {
    renderPage()

    const input = screen.getByLabelText(cap.page.jumpToDate)
    fireEvent.change(input, { target: { value: '10.12.2026' } })

    expect(screen.getByTestId('location-search')).toHaveTextContent('?week=2026-12-07')
  })

  describe('AUT-1903: staffing in the day header', () => {
    function staffedWeek(): WorkshopCapacityWeek {
      const week = buildWeek()
      week.days = week.days.map((day) => {
        if (day.date === '2026-10-14') {
          return {
            ...day,
            mechanicCount: 3,
            presentMechanicCount: 1,
            availableHours: 8,
            bookedHours: 11,
            freeHours: 0,
            utilizationPercent: 137.5,
            isOverbooked: true,
            absentMechanicNames: ['Florian Brandl', 'Lukas Hofer'],
          }
        }
        if (day.date === '2026-10-17') {
          return {
            ...day,
            mechanicCount: 3,
            presentMechanicCount: 0,
            availableHours: 0,
            bookedHours: 1.5,
            freeHours: 0,
            utilizationPercent: null,
            isOverbooked: true,
          }
        }
        return day
      })
      return week
    }

    it('WHEN mechanics are away THEN the header shows present of all, hours and absent names in the tooltip', () => {
      mockCapacity({ data: staffedWeek() })
      renderPage()

      const lines = screen.getAllByTestId('capacity-day-staffing')
      expect(lines).toHaveLength(2)
      expect(lines[0]).toHaveTextContent('1 von 3 Mechanikern · 8 h verfügbar')
      expect(lines[0]).toHaveAttribute('title', 'Abwesend: Florian Brandl, Lukas Hofer')
    })

    it('WHEN nobody works THEN the header says no mechanics and 0 h', () => {
      mockCapacity({ data: staffedWeek() })
      renderPage()

      const lines = screen.getAllByTestId('capacity-day-staffing')
      expect(lines[1]).toHaveTextContent('Keine Mechaniker · 0 h verfügbar')
      expect(lines[1]).not.toHaveAttribute('title')
    })

    it('WHEN hours exceed the mechanic hours, also with none working, THEN the day total is flagged over', () => {
      mockCapacity({ data: staffedWeek() })
      renderPage()

      const cells = screen.getAllByTestId('capacity-totals-row')[0].querySelectorAll('td')
      expect(cells[2]).toHaveAttribute('data-utilization', 'over')
      expect(cells[5]).toHaveAttribute('data-utilization', 'over')
      expect(cells[5]).toHaveTextContent(cap.cell.overbooked.replace('{{hours}}', '1,5 h'))
    })

    it('WHEN the site has no mechanics THEN no staffing line shows', () => {
      renderPage()

      expect(screen.queryByTestId('capacity-day-staffing')).not.toBeInTheDocument()
    })
  })

  it('renders bays as rows and all seven days as columns', () => {
    renderPage()

    expect(screen.getByRole('heading', { name: cap.page.title })).toBeInTheDocument()
    expect(screen.getAllByRole('rowheader').map((header) => header.textContent)).toEqual([
      'Bay 1',
      'Bay 2',
      cap.weekGrid.total,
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
          plannedHoursSource: 'POSITIONS' as const,
          scheduledStartAt: '2026-10-12T07:00:00.000Z',
          scheduledEndAt: '2026-10-12T08:00:00.000Z',
          blocksFrom: '2026-10-12T07:00:00.000Z',
          blocksUntil: '2026-10-12T08:00:00.000Z',
          vehicleLabel: null,
          customerName: null,
          mechanicName: null,
          taskTitles: [],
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
      cap.weekGrid.total,
    ])
    expect(screen.getByRole('link', { name: /WO-CAP-9/ })).toHaveAttribute('href', '/workshop/orders/order-9')
    expect(
      screen.getByText(
        i18n.t('capacity.weekGrid.dayBooked', {
          ns: 'workshop',
          hours: formattedHours(6.9),
        }),
      ),
    ).toBeInTheDocument()
  })

  it('AUT-2136: WHEN a bay is inactive THEN its row stays, marked inaktiv, without free-hours status', () => {
    const [bay1, bay2] = buildBays()
    mockCapacity({ data: buildWeek([{ ...bay1, isActive: false }, bay2]) })
    renderPage()

    expect(screen.getAllByRole('rowheader').map((header) => header.textContent)).toEqual([
      'Bay 1 (inaktiv)',
      'Bay 2',
      cap.weekGrid.total,
    ])
    const inactiveRow = screen.getByRole('rowheader', { name: 'Bay 1 (inaktiv)' }).closest('tr')!
    expect(inactiveRow.querySelector('[role="meter"]')).toBeNull()
    expect(inactiveRow).not.toHaveTextContent(/frei/)
  })

  it('AUT-1905: WHEN the week has data THEN each day shows a Gesamt footer and the head shows the week total', () => {
    const week = buildWeek()
    week.days[0] = {
      ...week.days[0],
      bookedHours: 17.1,
      availableHours: 19,
      freeHours: 1.9,
      utilizationPercent: 90,
    }
    week.days[1] = {
      ...week.days[1],
      bookedHours: 19.5,
      availableHours: 19,
      freeHours: 0,
      utilizationPercent: 102.6,
    }
    week.totals = {
      availableHours: 95,
      bookedHours: 36.6,
      freeHours: 58.4,
      utilizationPercent: 38.5,
    }
    mockCapacity({ data: week })
    renderPage()

    const row = screen.getByTestId('capacity-totals-row')
    expect(row).toHaveTextContent(cap.weekGrid.total)
    const cells = row.querySelectorAll('td')
    expect(cells).toHaveLength(7)
    expect(cells[0]).toHaveTextContent(
      `${formattedHours(17.1)} / ${formattedHours(19)}${formattedHours(1.9)} frei · 90 %`,
    )
    expect(cells[0]).toHaveAttribute('data-utilization', 'normal')
    expect(cells[1]).toHaveAttribute('data-utilization', 'over')
    expect(cells[1]).toHaveTextContent(cap.weekGrid.totalHigh)
    expect(cells[1]).toHaveTextContent('102,6 %')
    expect(cells[2]).toHaveTextContent('0 %')
    expect(cells[5]).toHaveTextContent('0 %')
    expect(cells[6]).toHaveTextContent(cap.cell.closed)
    expect(screen.getByTestId('capacity-week-total')).toHaveTextContent(
      `${cap.page.weekTotal}: ${formattedHours(36.6)} / ${formattedHours(95)} · ${formattedHours(58.4)} noch frei · 38,5 %`,
    )
  })

  it('AUT-1905: WHEN a day is closed but has orders THEN the footer shows the booked hours', () => {
    const week = buildWeek()
    week.days[6] = { ...week.days[6], bookedHours: 3 }
    mockCapacity({ data: week })
    renderPage()

    const cells = screen.getByTestId('capacity-totals-row').querySelectorAll('td')
    expect(cells[6]).toHaveTextContent(
      i18n.t('capacity.weekGrid.dayBooked', {
        ns: 'workshop',
        hours: formattedHours(3),
      }),
    )
  })

  it('AUT-1905: WHEN there are no bays THEN neither totals footer nor week total render', () => {
    mockCapacity({ data: buildWeek([]) })
    renderPage()

    expect(screen.queryByTestId('capacity-totals-row')).not.toBeInTheDocument()
    expect(screen.queryByTestId('capacity-week-total')).not.toBeInTheDocument()
  })

  it('hides the unassigned row when every order has a bay', () => {
    renderPage()

    expect(screen.queryByTestId('capacity-unassigned-row')).not.toBeInTheDocument()
  })

  it('shows the free hours per cell and links each order chip to the order', () => {
    renderPage()

    expect(screen.getByText(i18n.t('capacity.cell.free', { ns: 'workshop', hours: '3 h' }))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /WO-CAP-1/ })).toHaveAttribute('href', '/workshop/orders/order-1')
  })

  it('AUT-1911: WHEN the week loads THEN start time, customer, mechanic initials and first task show without hover', () => {
    renderPage()

    const chip = screen.getByRole('link', { name: /WO-CAP-1/ })
    expect(within(chip).getByTestId('capacity-chip-meta')).toHaveTextContent(/^\d{2}:\d{2}Johanna Huber$/)
    expect(within(chip).getByTestId('capacity-chip-customer')).toHaveTextContent('Johanna Huber')
    expect(within(chip).getByTestId('capacity-chip-mechanic')).toHaveTextContent('LH')
    expect(within(chip).getByTestId('capacity-chip-task')).toHaveTextContent('Kupplung')
  })

  it('AUT-1911: WHEN the details button is tapped THEN vehicle and all tasks show; an order without extras shows dashes and no tasks', () => {
    renderPage()

    expect(screen.queryByTestId('capacity-chip-details')).not.toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: /WO-CAP-1/ })[0])
    const details = screen.getByTestId('capacity-chip-details')
    expect(details).toHaveTextContent('VW Golf · W-CAP-1')
    expect(details).toHaveTextContent('Kupplung')
    expect(details).toHaveTextContent('Ölwechsel')
    fireEvent.keyDown(details, { key: 'Escape' })

    fireEvent.click(screen.getAllByRole('button', { name: /WO-CAP-2/ })[0])
    const bare = screen.getByTestId('capacity-chip-details')
    expect(bare).toHaveTextContent(i18n.t('capacity.chip.details.noTasks', { ns: 'workshop' }))
    expect(within(screen.getByRole('link', { name: /WO-CAP-2/ })).queryByTestId('capacity-chip-mechanic')).toBeNull()
  })

  it('AUT-1909: WHEN days are before today THEN they are muted without free hours and today is highlighted', () => {
    mockCapacity({ data: buildWeek(buildBays(), '2026-10-13') })
    renderPage()

    // today is Tue 13.10.: only Mon 12.10. is past
    const pastCells = document.querySelectorAll('[data-past="true"]')
    // the bay cells plus the Gesamt footer cell of Monday
    expect(pastCells).toHaveLength(buildBays().length + 1)
    pastCells.forEach((cell) => {
      expect(cell.textContent).not.toMatch(/frei|free|%/i)
      expect(cell.textContent).not.toContain('Vergangen')
    })
    // only Bay 1 has bookings on the past Monday
    expect(screen.getAllByText(/belegt$/).length).toBeGreaterThan(0)
    expect(document.querySelectorAll('th[data-today="true"]')).toHaveLength(1)
    expect(document.querySelectorAll('[data-past="false"]')).toHaveLength(buildBays().length * 6 + 6)
    expect(screen.getAllByText(cap.weekGrid.today)).toHaveLength(1)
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
          plannedHoursSource: 'POSITIONS' as const,
          dayIndex,
          dayCount: 3,
          scheduledStartAt: '2026-10-12T08:00:00.000Z',
          scheduledEndAt: '2026-10-12T09:00:00.000Z',
          blocksFrom: '2026-10-12T08:00:00.000Z',
          blocksUntil: '2026-10-12T09:00:00.000Z',
          vehicleLabel: null,
          customerName: null,
          mechanicName: null,
          taskTitles: [],
          carriedOverFrom: null,
        },
      ],
    })
    bays[1].days = bays[1].days.map((cell, index) => (index >= 3 && index <= 5 ? multiDay(cell.date, index - 2) : cell))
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
      .getByText(
        i18n.t('capacity.cell.overbooked', {
          ns: 'workshop',
          hours: formattedHours(0.5),
        }),
      )
      .closest('[data-overbooked]')
    expect(overbooked).toHaveAttribute('data-overbooked', 'true')
    expect(
      screen.getByText(i18n.t('capacity.cell.free', { ns: 'workshop', hours: '3 h' })).closest('[data-overbooked]'),
    ).toHaveAttribute('data-overbooked', 'false')
  })

  it('AUT-3824: WHEN a bay is occupied all day THEN it offers no planning, WHEN only overbooked THEN it keeps its free time', () => {
    const [bay1, bay2] = buildBays()
    const [monday, tuesday, ...rest] = bay1.days
    const occupied = { ...monday, bookedHours: 9.5, freeHours: 0 }
    const overloaded = { ...tuesday, bookedHours: 2, freeHours: 7.5, isOverbooked: true, overloadHours: 1.5 }
    mockCapacity({ data: buildWeek([{ ...bay1, days: [occupied, overloaded, ...rest] }, bay2]) })
    renderPage()

    const cells = screen.getByRole('rowheader', { name: 'Bay 1' }).closest('tr')!.querySelectorAll('td')
    expect(cells[0]).toHaveTextContent(cap.cell.fullyBooked)
    expect(within(cells[0]).queryByRole('link', { name: /im Planer planen/ })).not.toBeInTheDocument()
    expect(cells[1]).toHaveTextContent(cap.cell.overbooked.replace('{{hours}}', formattedHours(1.5)))
    expect(cells[1]).toHaveTextContent(cap.cell.free.replace('{{hours}}', formattedHours(7.5)))
    expect(within(cells[1]).getByRole('link', { name: /im Planer planen/ })).toBeInTheDocument()
  })

  it('AUT-3837: WHEN today has no time left for an empty bay THEN it says so and offers no planning', () => {
    const bays = buildBays()
    bays[0].days[0] = { ...bays[0].days[0], bookedHours: 0, freeHours: 0, orders: [] }
    mockCapacity({ data: buildWeek(bays) })
    renderPage()

    const cell = screen.getByRole('cell', { name: new RegExp(`^${bays[0].name}.*12\\.`) })
    expect(cell).toHaveTextContent(cap.cell.noneLeft)
    expect(cell).not.toHaveTextContent(cap.cell.fullyBooked)
    expect(within(cell).queryByRole('link', { name: /planen/i })).not.toBeInTheDocument()
  })

  // Regression: the meter label and value text were hard-coded English on the German page.
  it('announces the booked hours of a cell in German', () => {
    renderPage()

    const meters = screen.getAllByRole('meter', {
      name: 'Bay 1 belegte Stunden',
    })
    expect(meters.map((meter) => meter.getAttribute('aria-valuetext'))).toContain(
      `${formattedHours(6.5)} von ${formattedHours(9.5)}`,
    )
  })

  it('moves one week at a time from the shown week and returns to the current week', () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: cap.page.nextWeek }))
    expect(workshopApi.useWorkshopCapacityWeek).toHaveBeenLastCalledWith('2026-10-19', undefined)

    fireEvent.click(screen.getByRole('button', { name: cap.page.previousWeek }))
    expect(workshopApi.useWorkshopCapacityWeek).toHaveBeenLastCalledWith('2026-10-12', undefined)

    fireEvent.click(screen.getByRole('button', { name: cap.page.thisWeek }))
    expect(workshopApi.useWorkshopCapacityWeek).toHaveBeenLastCalledWith(undefined, undefined)
  })

  it('marks carried-over orders on today: overdue when scheduled, occupied when on the floor', () => {
    const today = emptyCell('2026-10-13', 9.5)
    mockCapacity({
      data: buildWeek([
        {
          id: 'bay-1',
          name: 'Bay 1',
          kind: 'OTHER' as const,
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
                      plannedHoursSource: 'POSITIONS' as const,
                      dayIndex: 1,
                      dayCount: 1,
                      scheduledStartAt: '2026-10-12T06:00:00.000Z',
                      scheduledEndAt: '2026-10-12T07:00:00.000Z',
                      blocksFrom: '2026-10-12T06:00:00.000Z',
                      blocksUntil: '2026-10-12T07:00:00.000Z',
                      vehicleLabel: null,
                      customerName: null,
                      mechanicName: null,
                      taskTitles: [],
                      carriedOverFrom: '2026-10-12',
                    },
                    {
                      orderId: 'busy',
                      orderNumber: 'WO-BUSY',
                      status: 'IN_PROGRESS' as const,
                      occupancyKind: 'BOOKING' as const,
                      plate: 'W-BUSY',
                      plannedLaborHours: 3,
                      plannedHoursSource: 'POSITIONS' as const,
                      dayIndex: 1,
                      dayCount: 1,
                      scheduledStartAt: '2026-10-05T06:00:00.000Z',
                      scheduledEndAt: '2026-10-05T07:00:00.000Z',
                      blocksFrom: '2026-10-05T06:00:00.000Z',
                      blocksUntil: '2026-10-05T07:00:00.000Z',
                      vehicleLabel: null,
                      customerName: null,
                      mechanicName: null,
                      taskTitles: [],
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

  it('AUT-1901: marks only appointment-based hours and keeps the plate visible', () => {
    const bays = buildBays()
    bays[0].days[0].orders[1] = {
      ...bays[0].days[0].orders[1],
      plannedHoursSource: 'APPOINTMENT',
    }
    mockCapacity({ data: buildWeek(bays) })
    renderPage()
    const appointment = screen.getByRole('link', { name: /WO-CAP-2/ })
    const badge = within(appointment).getByTestId('capacity-chip-appointment-hours')
    expect(badge).toHaveTextContent(i18n.t('capacity.chip.hoursAppointment', { ns: 'workshop' }))
    expect(badge).toHaveAttribute('title', i18n.t('capacity.chip.noLaborTime', { ns: 'workshop' }))
    expect(within(appointment).getByText('W-CAP-2')).toBeInTheDocument()
    const positions = screen.getByRole('link', { name: /WO-CAP-1/ })
    expect(within(positions).queryByTestId('capacity-chip-appointment-hours')).not.toBeInTheDocument()
  })

  it.each(['COMPLETED', 'INVOICED'] as const)('AUT-3827: shows a %s order muted as done, not as an open status', (status) => {
    const bays = buildBays()
    bays[0].days[0].orders[0] = { ...bays[0].days[0].orders[0], status }
    mockCapacity({ data: buildWeek(bays) })
    renderPage()

    const finished = screen.getByRole('link', { name: /WO-CAP-1/ })
    expect(within(finished).getByText(i18n.t('capacity.chip.done', { ns: 'workshop' }))).toBeInTheDocument()
    expect(finished.closest('[data-finished="true"]')).not.toBeNull()
    expect(screen.getByRole('link', { name: /WO-CAP-2/ }).closest('[data-finished="true"]')).toBeNull()
  })

  it('shows no carried-over marker for orders on their planned day', () => {
    renderPage()

    expect(screen.queryByTestId('capacity-chip-carried-over')).not.toBeInTheDocument()
  })

  it('offers a site selector for the sites the user can access', () => {
    renderPage()

    expect(screen.getByRole('combobox', { name: cap.page.switchSite })).toBeInTheDocument()
  })

  it('AUT-1910: WHEN another site is viewed THEN it is requested for that site, the week is kept and the active site is not changed', () => {
    renderPage('/?siteId=site-second')
    fireEvent.click(screen.getByRole('button', { name: cap.page.nextWeek }))

    expect(vi.mocked(workshopApi.useWorkshopCapacityWeek).mock.calls.at(-1)).toEqual(['2026-10-19', 'site-second'])
    expect(screen.getByTestId('capacity-view-site-note')).toHaveTextContent('Second site')
  })

  it('AUT-1910: WHEN another site is viewed THEN order chips are not links and the free-slot search is hidden', () => {
    renderPage('/?siteId=site-second')

    expect(screen.getByText('WO-CAP-1')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /WO-CAP-1/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: cap.slots.title })).not.toBeInTheDocument()
  })

  it('AUT-1910: WHEN the active site is shown THEN order chips link to the order and the free-slot search is offered', () => {
    renderPage()

    expect(screen.getByRole('link', { name: /WO-CAP-1/ })).toHaveAttribute('href', '/workshop/orders/order-1')
    expect(screen.getByRole('heading', { name: cap.slots.title })).toBeInTheDocument()
  })

  it('AUT-1910: WHEN another site without bays is viewed THEN no bay settings link is offered', () => {
    mockCapacity({ data: buildWeek([]) })
    renderPage('/?siteId=site-second')

    expect(screen.getByText(cap.page.noBays)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: cap.page.openBaySettings })).not.toBeInTheDocument()
  })

  it.each(['/?siteId=site-main', '/?siteId=foreign'])(
    'AUT-1910: WHEN the url is %s THEN the active site is shown without a note',
    (entry) => {
      renderPage(entry)
      expect(vi.mocked(workshopApi.useWorkshopCapacityWeek).mock.calls.at(-1)?.[1]).toBeUndefined()
      expect(screen.queryByTestId('capacity-view-site-note')).not.toBeInTheDocument()
    },
  )

  describe('AUT-3823: "Planen" in the view of another site', () => {
    const planButton = () => screen.getAllByRole('button', { name: /im Planer planen/ })[0]
    // A function: i18n starts in beforeAll, so a t() call here in the describe body would not find any text yet.
    const title = () => i18n.t('capacity.switchAndPlan.title', { ns: 'workshop', site: 'Second site' })

    it('WHEN the active site is shown THEN "Planen" stays a planner link without a question', () => {
      renderPage()

      expect(screen.getAllByRole('link', { name: /im Planer planen/ })[0]).toHaveAttribute(
        'href',
        expect.stringContaining('/workshop/planner?date=2026-10-12&bayId='),
      )
      expect(screen.queryByRole('button', { name: /im Planer planen/ })).not.toBeInTheDocument()
    })

    it('WHEN it is clicked THEN it asks with the site name and opens nothing yet', () => {
      renderPage('/workshop/capacity?siteId=site-second')

      expect(screen.queryByRole('link', { name: /im Planer planen/ })).not.toBeInTheDocument()
      fireEvent.click(planButton())

      expect(screen.getByRole('alertdialog', { name: title() })).toBeInTheDocument()
      expect(switchSite).not.toHaveBeenCalled()
      expect(screen.getByTestId('location-search')).toHaveTextContent('?siteId=site-second')
    })

    it('WHEN it is confirmed THEN the site is switched first and the planner opens with that bay and day', async () => {
      renderPage('/workshop/capacity?siteId=site-second')
      fireEvent.click(planButton())
      fireEvent.click(screen.getByRole('button', { name: cap.switchAndPlan.confirm }))

      expect(switchSite).toHaveBeenCalledWith('site-second')
      await waitFor(() =>
        expect(screen.getByTestId('location-search')).toHaveTextContent(/\?date=2026-10-12&bayId=[^&]+&action=create/),
      )
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })

    it('WHEN it is cancelled THEN neither the site nor the page changes', () => {
      renderPage('/workshop/capacity?siteId=site-second')
      fireEvent.click(planButton())
      fireEvent.click(screen.getByRole('button', { name: cap.switchAndPlan.cancel }))

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(switchSite).not.toHaveBeenCalled()
      expect(screen.getByTestId('location-search')).toHaveTextContent('?siteId=site-second')
    })

    it('WHEN the switch fails THEN the error is shown and the planner does not open', async () => {
      switchSite.mockRejectedValue(new Error('Kein Zugriff'))
      renderPage('/workshop/capacity?siteId=site-second')
      fireEvent.click(planButton())
      fireEvent.click(screen.getByRole('button', { name: cap.switchAndPlan.confirm }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(cap.switchAndPlan.failed))
      expect(screen.getByRole('alertdialog', { name: title() })).toBeInTheDocument()
      expect(screen.getByTestId('location-search')).toHaveTextContent('?siteId=site-second')
    })

    it('WHEN the switch is running THEN the buttons are disabled and the reason is shown', () => {
      vi.mocked(sitesApi.useSetActiveSite).mockReturnValue({
        mutateAsync: switchSite,
        isPending: true,
      } as unknown as ReturnType<typeof sitesApi.useSetActiveSite>)
      renderPage('/workshop/capacity?siteId=site-second')
      fireEvent.click(planButton())

      expect(screen.getByRole('button', { name: cap.switchAndPlan.confirm })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(cap.switchAndPlan.pending)
    })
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
        plannedHoursSource: 'POSITIONS' as const,
        dayIndex: 1,
        dayCount: 1,
        scheduledStartAt: '2026-10-12T06:00:00.000Z',
        scheduledEndAt: '2026-10-12T07:00:00.000Z',
        blocksFrom: '2026-10-12T06:00:00.000Z',
        blocksUntil: '2026-10-12T07:00:00.000Z',
        vehicleLabel: null,
        customerName: null,
        mechanicName: null,
        taskTitles: [],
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
          days: dayDefinitions.map((day) => ({
            ...emptyCell(day.date, 0),
            absence: 'LEAVE' as const,
          })),
        },
      ]
      week.unassignedMechanic = week.unassignedMechanic.map((cell) =>
        cell.date === '2026-10-14'
          ? {
              ...cell,
              bookedHours: 2,
              orders: [mechanicOrder('order-m2', 'WO-NOMECH', 2)],
            }
          : cell,
      )
      return week
    }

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

  it('AUT-1913: WHEN the week year has no holidays THEN the shared hint with the setup link shows for admins', () => {
    mockHolidays(0)
    renderPage()

    expect(screen.getByTestId('holidays-missing')).toHaveTextContent('Keine Feiertage für 2026')
    expect(screen.getByRole('link', { name: deHr.leave.bookingSheet.holidaysSetup })).toHaveAttribute(
      'href',
      '/settings/hours',
    )
  })

  it('AUT-1910: WHEN another site is viewed THEN the active-site holidays hint is not shown', () => {
    mockHolidays(0)
    renderPage('/workshop/capacity?siteId=site-second')

    expect(screen.queryByTestId('holidays-missing')).not.toBeInTheDocument()
  })

  it('AUT-1913: WHEN holidays exist THEN no hint shows', () => {
    renderPage()

    expect(screen.queryByTestId('holidays-missing')).not.toBeInTheDocument()
  })

  it('AUT-1913: WHEN the role cannot manage holidays THEN the hint shows without the setup link', () => {
    mockHolidays(0)
    session.role = 'SALES'
    renderPage()

    expect(screen.getByTestId('holidays-missing')).toBeInTheDocument()
    expect(
      screen.queryByRole('link', {
        name: deHr.leave.bookingSheet.holidaysSetup,
      }),
    ).not.toBeInTheDocument()
  })
})

describe('AUT-3833: overbooked and absent mechanics show in the day header', () => {
  const order = buildBays()[0].days[0].orders[0]

  /** Tue: Lukas 11 h of 6 h, Florian on leave with an order. Past Monday: Lukas overbooked too. */
  function conflictWeek(today = '2026-10-13'): WorkshopCapacityWeek {
    const week = buildWeek(buildBays(), today)
    const mechanicDays = (patch: Record<string, object>) =>
      dayDefinitions.map((day) => ({
        ...emptyCell(day.date, 6),
        absence: null,
        absenceDayPart: null,
        ...patch[day.date],
      }))
    const overbooked = { bookedHours: 11, freeHours: 0, isOverbooked: true, overloadHours: 5, orders: [order] }
    week.mechanics = [
      { id: 'm-1', name: 'Lukas Hofer', days: mechanicDays({ '2026-10-12': overbooked, '2026-10-13': overbooked }) },
      {
        id: 'm-2',
        name: 'Florian Brandl',
        days: mechanicDays({
          '2026-10-13': { capacityHours: 0, absence: 'LEAVE', absenceDayPart: 'FULL', orders: [order] },
          '2026-10-14': { capacityHours: 0, absence: 'LEAVE', absenceDayPart: 'FULL' },
        }),
      },
    ]
    return week
  }

  const overbookedText = '1 Mechaniker überbucht'
  const awayText = '1 Mechaniker abwesend mit Aufträgen'
  const search = () => screen.getByTestId('location-search')

  beforeEach(() => {
    vi.mocked(sitesApi.useMySites).mockReturnValue({ data: [], isLoading: false } as unknown as ReturnType<
      typeof sitesApi.useMySites
    >)
    mockHolidays(1)
  })

  afterEach(() => {
    window.innerWidth = 1024
    cleanup()
  })

  it('WHEN a mechanic is overbooked or absent with orders THEN the bay view names both in the day header, past days not', () => {
    mockCapacity({ data: conflictWeek() })
    renderPage()

    expect(screen.getAllByTestId('capacity-day-conflicts')).toHaveLength(1)
    expect(screen.getByRole('link', { name: overbookedText })).toBeVisible()
    expect(screen.getByRole('link', { name: awayText })).toBeVisible()
  })

  it('WHEN the hint is clicked THEN the mechanic view opens at that day and the week stays', () => {
    mockCapacity({ data: conflictWeek() })
    renderPage('/workshop/capacity?week=2026-10-12')

    fireEvent.click(screen.getByRole('link', { name: overbookedText }))

    expect(search()).toHaveTextContent('?week=2026-10-12&view=mechanic&day=2026-10-13')
    expect(screen.getByTestId('capacity-mechanic-grid').querySelector('th[data-target-day]')).toHaveTextContent('13. Okt.')
  })

  it('WHEN a bay is overbooked THEN the mechanic view says so and leads back to the bay view', () => {
    mockCapacity({ data: conflictWeek() })
    renderPage('/workshop/capacity?week=2026-10-12&view=mechanic')

    // Tuesday (bay 2) and the closed Sunday with an order.
    const links = screen.getAllByRole('link', { name: '1 Arbeitsplatz überbucht' })
    expect(links).toHaveLength(2)
    fireEvent.click(links[0])

    expect(search()).toHaveTextContent('?week=2026-10-12&day=2026-10-13')
    expect(screen.queryByTestId('capacity-mechanic-grid')).not.toBeInTheDocument()
  })

  it('WHEN nothing is overbooked or absent with orders THEN no hint shows', () => {
    mockCapacity({ data: buildWeek() })
    renderPage()

    expect(screen.queryByTestId('capacity-day-conflicts')).not.toBeInTheDocument()
  })

  it('WHEN a phone opens the bay view on a linked day THEN that day is picked and shows the hints', () => {
    window.innerWidth = 375
    mockCapacity({ data: conflictWeek('2026-10-12') })
    renderPage('/workshop/capacity?day=2026-10-13')

    const dayView = screen.getByTestId('capacity-day-view')
    expect(within(dayView).getByRole('button', { pressed: true })).toHaveTextContent('13')
    expect(within(dayView).getByRole('link', { name: overbookedText })).toBeVisible()
    expect(within(dayView).getByRole('link', { name: awayText })).toBeVisible()
  })

  it('WHEN the view is toggled by hand THEN the linked day is dropped', () => {
    mockCapacity({ data: conflictWeek() })
    renderPage('/workshop/capacity?view=mechanic&day=2026-10-13')

    fireEvent.click(screen.getByRole('radio', { name: deWorkshop.board.viewMode.byBay }))

    expect(search()).toBeEmptyDOMElement()
  })
})
