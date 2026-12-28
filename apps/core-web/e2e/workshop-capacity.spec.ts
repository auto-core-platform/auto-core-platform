import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { collectFlowErrors as collectAllFlowErrors } from './helpers/flow-errors'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { expectNoPageScroll } from './utils/phone-layout'

const C = DE_WORKSHOP.capacity

type DemoOrder = {
  id: string
  number: string
  status: 'SCHEDULED' | 'INTAKE' | 'IN_PROGRESS' | 'COMPLETED' | 'INVOICED'
  plate: string
  hours: number
  start: string
  end?: string
  dayIndex?: number
  dayCount?: number
  carriedOverFrom?: string
  hoursSource?: 'POSITIONS' | 'APPOINTMENT'
  vehicle?: string
  customer?: string
  mechanic?: string
  tasks?: string[]
}

const WEEK_DAYS = [
  { date: '2026-10-12', capacityHours: 9.5, openTime: '07:30', closeTime: '17:00' },
  { date: '2026-10-13', capacityHours: 9.5, openTime: '07:30', closeTime: '17:00' },
  { date: '2026-10-14', capacityHours: 9.5, openTime: '07:30', closeTime: '17:00' },
  { date: '2026-10-15', capacityHours: 9.5, openTime: '07:30', closeTime: '17:00' },
  { date: '2026-10-16', capacityHours: 9.5, openTime: '07:30', closeTime: '17:00' },
  { date: '2026-10-17', capacityHours: 4, openTime: '08:00', closeTime: '12:00' },
  { date: '2026-10-18', capacityHours: 0, openTime: null, closeTime: null },
]

const DEMO_ORDERS: Record<string, Record<string, DemoOrder[]>> = {
  'Bay 1': {
    '2026-10-12': [
      { id: 'demo-101', number: 'WO-DEMO-101', status: 'SCHEDULED', plate: 'W 123 AB', hours: 2.5, start: '2026-10-12T06:00:00.000Z', vehicle: 'VW Golf', customer: 'Johanna Huber', mechanic: 'Lukas Hofer', tasks: ['Kupplung wechseln', 'Ölwechsel'] },
      { id: 'demo-102', number: 'WO-DEMO-102', status: 'INTAKE', plate: 'W 456 CD', hours: 4, start: '2026-10-12T09:00:00.000Z' },
    ],
    '2026-10-13': [
      { id: 'demo-103', number: 'WO-DEMO-103', status: 'IN_PROGRESS', plate: 'G 789 EF', hours: 6, start: '2026-10-13T06:00:00.000Z' },
    ],
  },
  'Bay 2': {
    '2026-10-13': [
      { id: 'demo-201', number: 'WO-DEMO-201', status: 'IN_PROGRESS', plate: 'K 111 GH', hours: 7, start: '2026-10-13T05:30:00.000Z' },
      { id: 'demo-202', number: 'WO-DEMO-202', status: 'SCHEDULED', plate: 'K 222 JK', hours: 3.5, start: '2026-10-13T07:00:00.000Z' },
    ],
    '2026-10-14': [
      { id: 'demo-203', number: 'WO-DEMO-203', status: 'SCHEDULED', plate: 'L 333 LM', hours: 2, start: '2026-10-14T05:30:00.000Z', hoursSource: 'APPOINTMENT' },
      { id: 'demo-205', number: 'WO-DEMO-MULTI', status: 'IN_PROGRESS', plate: 'M 777 XY', hours: 4.7, start: '2026-10-14T05:30:00.000Z', dayIndex: 1, dayCount: 3 },
    ],
    '2026-10-15': [
      { id: 'demo-205', number: 'WO-DEMO-MULTI', status: 'IN_PROGRESS', plate: 'M 777 XY', hours: 4.7, start: '2026-10-14T05:30:00.000Z', dayIndex: 2, dayCount: 3 },
    ],
    '2026-10-16': [
      { id: 'demo-205', number: 'WO-DEMO-MULTI', status: 'IN_PROGRESS', plate: 'M 777 XY', hours: 4.7, start: '2026-10-14T05:30:00.000Z', dayIndex: 3, dayCount: 3 },
    ],
    '2026-10-17': [
      { id: 'demo-204', number: 'WO-DEMO-204', status: 'SCHEDULED', plate: 'M 444 NO', hours: 1.5, start: '2026-10-17T06:00:00.000Z' },
    ],
  },
  'Bay 3': {
    '2026-10-14': [
      { id: 'demo-205', number: 'WO-DEMO-205', status: 'IN_PROGRESS', plate: 'S 666 RT', hours: 3, start: '2026-10-09T06:00:00.000Z', carriedOverFrom: '2026-10-09' },
      { id: 'demo-206', number: 'WO-DEMO-206', status: 'SCHEDULED', plate: 'T 777 UV', hours: 1, start: '2026-10-13T06:00:00.000Z', carriedOverFrom: '2026-10-13' },
    ],
    '2026-10-18': [
      { id: 'demo-302', number: 'WO-DEMO-302', status: 'SCHEDULED', plate: 'S 666 TU', hours: 2, start: '2026-10-18T08:00:00.000Z' },
    ],
    '2026-10-15': [
      { id: 'demo-301', number: 'WO-DEMO-301', status: 'INTAKE', plate: 'N 555 PQ', hours: 9.5, start: '2026-10-15T05:30:00.000Z' },
    ],
  },
}

type DemoOrders = typeof DEMO_ORDERS

/** The appointment the API sends: it ends at `end` (default: start plus hours) and blocks the bay while open. */
function bookedWindow(order: DemoOrder) {
  const scheduledEndAt = order.end ?? new Date(Date.parse(order.start) + order.hours * 3_600_000).toISOString()
  const blocks = order.status !== 'COMPLETED' && order.status !== 'INVOICED'
  return { scheduledEndAt, blocksFrom: blocks ? order.start : null, blocksUntil: blocks ? scheduledEndAt : null }
}

/** `orderDate` looks up the demo orders by weekday position, so shifted weeks show the same orders on their own dates. */
function buildCell(bayName: string, day: (typeof WEEK_DAYS)[number], orderDate = day.date, source: DemoOrders = DEMO_ORDERS) {
  const orders = source[bayName]?.[orderDate] ?? []
  const booked = orders.reduce((sum, order) => sum + order.hours, 0)
  return {
    date: day.date,
    capacityHours: day.capacityHours,
    bookedHours: booked,
    freeHours: Math.max(0, day.capacityHours - booked),
    isOverbooked: booked > day.capacityHours,
    overloadHours: Math.max(0, booked - day.capacityHours),
    orders: orders.map((order) => ({
      orderId: order.id,
      orderNumber: order.number,
      status: order.status,
      occupancyKind: 'BOOKING',
      plate: order.plate,
      vehicleLabel: order.vehicle ?? null,
      customerName: order.customer ?? null,
      mechanicName: order.mechanic ?? null,
      taskTitles: order.tasks ?? [],
      plannedLaborHours: order.hours,
      plannedHoursSource: order.hoursSource ?? 'POSITIONS',
      dayIndex: order.dayIndex ?? 1,
      dayCount: order.dayCount ?? 1,
      scheduledStartAt: order.start,
      carriedOverFrom: order.carriedOverFrom ?? null,
      ...bookedWindow(order),
    })),
  }
}

const UNASSIGNED_ORDER: DemoOrder = {
  id: 'demo-901',
  number: 'WO-DEMO-901',
  status: 'INTAKE',
  plate: 'W 901 XY',
  hours: 0.4,
  start: '2026-10-14T07:00:00.000Z',
}

function dayBookedHours(weekDate: string, source: DemoOrders = DEMO_ORDERS): number {
  return Object.values(source).reduce(
    (sum, byDay) => sum + (byDay[weekDate] ?? []).reduce((daySum, order) => daySum + order.hours, 0),
    0,
  )
}

const BAY_COUNT = 3

function dayBooked(dayIndex: number, withUnassigned: boolean, source: DemoOrders): number {
  return dayBookedHours(WEEK_DAYS[dayIndex].date, source) + (withUnassigned && dayIndex === 2 ? UNASSIGNED_ORDER.hours : 0)
}

function pool(available: number, booked: number) {
  return {
    availableHours: available,
    freeHours: Math.max(0, Math.round((available - booked) * 100) / 100),
    utilizationPercent: available > 0 ? Math.round((booked / available) * 1000) / 10 : null,
  }
}

function dayPool(dayIndex: number, capacityHours: number, withUnassigned: boolean, source: DemoOrders) {
  return pool(capacityHours * BAY_COUNT, dayBooked(dayIndex, withUnassigned, source))
}

function weekPool(withUnassigned: boolean, source: DemoOrders) {
  const days = WEEK_DAYS.map((_, index) => index)
  const booked = Math.round(days.reduce((sum, index) => sum + dayBooked(index, withUnassigned, source), 0) * 100) / 100
  const available = WEEK_DAYS.reduce((sum, day) => sum + day.capacityHours * BAY_COUNT, 0)
  return { bookedHours: booked, ...pool(available, booked) }
}

function buildWeek(weekStart: string, withUnassigned = true, today = '2026-10-12', source: DemoOrders = DEMO_ORDERS) {
  const days = WEEK_DAYS.map((day, index) => ({
    ...day,
    date: addDays(weekStart, index),
    isClosed: day.capacityHours === 0,
    holidayName: null,
  }))
  return {
    timezone: 'Europe/Vienna',
    today,
    weekStart,
    days: days.map(({ date, isClosed, openTime, closeTime, capacityHours, holidayName }, dayIndex) => ({
      date,
      isClosed,
      openTime,
      closeTime,
      capacityHours,
      bookedHours: dayBookedHours(WEEK_DAYS[dayIndex].date, source) + (withUnassigned && dayIndex === 2 ? UNASSIGNED_ORDER.hours : 0),
      ...dayPool(dayIndex, capacityHours, withUnassigned, source),
      holidayName,
      isOverbooked: false,
      mechanicCount: null,
      presentMechanicCount: null,
      absentMechanicNames: [] as string[],
    })),
    totals: weekPool(withUnassigned, source),
    unassigned: days.map((day, dayIndex) => {
      const orders = withUnassigned && dayIndex === 2 ? [UNASSIGNED_ORDER] : []
      return {
        date: day.date,
        capacityHours: 0,
        bookedHours: orders.reduce((sum, order) => sum + order.hours, 0),
        freeHours: 0,
        isOverbooked: false,
        orders: orders.map((order) => ({
          orderId: order.id,
          orderNumber: order.number,
          status: order.status,
          occupancyKind: 'BOOKING',
          plate: order.plate,
          vehicleLabel: null,
          customerName: null,
          mechanicName: null,
          taskTitles: [],
          plannedLaborHours: order.hours,
          plannedHoursSource: order.hoursSource ?? 'POSITIONS',
          scheduledStartAt: order.start,
          carriedOverFrom: null,
          dayIndex: 1,
          dayCount: 1,
        })),
      }
    }),
    ...buildMechanicRows(days.map((day) => day.date)),
    bays: ['Bay 1', 'Bay 2', 'Bay 3'].map((name, index) => ({
      id: `bay-demo-${index + 1}`,
      name,
      kind: 'OTHER' as const,
      sortOrder: index + 1,
      days: WEEK_DAYS.map((day, dayIndex) => buildCell(name, { ...day, date: days[dayIndex].date }, day.date, source)),
    })),
  }
}

const MECHANIC_ORDER = {
  orderId: 'demo-m1',
  orderNumber: 'WO-DEMO-M1',
  status: 'SCHEDULED',
  occupancyKind: 'BOOKING',
  plate: 'W 100 LH',
  vehicleLabel: null,
  customerName: null,
  mechanicName: null,
  taskTitles: [],
  plannedLaborHours: 6,
  dayIndex: 1,
  dayCount: 1,
  scheduledStartAt: '2026-10-12T06:00:00.000Z',
  carriedOverFrom: null,
}

/** Lukas works Mon-Fri 8 h with leave on Tue/Wed; Florian is on leave all week. */
function buildMechanicRows(dates: string[]) {
  const cell = (date: string, capacityHours: number, absence: 'LEAVE' | null, orders: unknown[] = []) => ({
    date,
    capacityHours,
    bookedHours: orders.length ? 6 : 0,
    freeHours: orders.length ? Math.max(0, capacityHours - 6) : capacityHours,
    isOverbooked: orders.length > 0 && capacityHours < 6,
    absence,
    orders,
  })
  const working = (index: number) => (index < 5 ? 8 : 0)
  return {
    mechanics: [
      {
        id: 'mech-demo-1',
        name: 'Lukas Hofer',
        days: dates.map((date, index) =>
          index === 1 || index === 2
            ? cell(date, 0, 'LEAVE')
            : cell(date, working(index), null, index === 0 ? [MECHANIC_ORDER] : []),
        ),
      },
      { id: 'mech-demo-2', name: 'Florian Brandl', days: dates.map((date) => cell(date, 0, 'LEAVE')) },
    ],
    unassignedMechanic: dates.map((date, index) => ({
      date,
      capacityHours: 0,
      bookedHours: index === 2 ? UNASSIGNED_ORDER.hours : 0,
      freeHours: 0,
      isOverbooked: false,
      orders:
        index === 2
          ? [
              {
                ...MECHANIC_ORDER,
                orderId: UNASSIGNED_ORDER.id,
                orderNumber: UNASSIGNED_ORDER.number,
                plate: UNASSIGNED_ORDER.plate,
                plannedLaborHours: UNASSIGNED_ORDER.hours,
                status: UNASSIGNED_ORDER.status,
              },
            ]
          : [],
    })),
  }
}

function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

function collectFlowErrors(page: Page) {
  const consoleErrors: string[] = []
  const failedResponses: string[] = []
  page.on('pageerror', (error) => consoleErrors.push(error.message))
  page.on('console', (msg) => {
    // Resource-load errors of unmocked endpoints are not part of this flow.
    if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) consoleErrors.push(msg.text())
  })
  page.on('response', (res) => {
    if (res.url().includes('/api/workshop/capacity') && res.status() >= 400) {
      failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`)
    }
  })
  return { consoleErrors, failedResponses }
}

const NATIONAL_DAY = {
  id: 'h-1',
  name: 'Nationalfeiertag',
  observedOn: '2026-10-26',
  repeatsAnnually: false,
  isClosed: true,
  openTime: null,
  closeTime: null,
  source: 'IMPORTED',
}

async function mockHolidays(page: Page, holidays: unknown[] = [NATIONAL_DAY]) {
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: holidays }) }),
  )
}

async function setupCapacityRoutes(
  page: Page,
  requestedUrls: string[],
  withUnassigned = true,
  holidays: unknown[] = [NATIONAL_DAY],
  today?: string,
  getSource: () => DemoOrders = () => DEMO_ORDERS,
) {
  await mockHolidays(page, holidays)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), async (route) => {
    const url = new URL(route.request().url())
    requestedUrls.push(url.search)
    const weekStart = url.searchParams.get('weekStart') ?? '2026-10-12'
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildWeek(weekStart, withUnassigned, today, getSource())),
    })
  })
}

/** Console, page and workshop/me API errors; resource-load noise of unmocked endpoints is not part of the flow. */
function collectAllFlowErrorsWithoutUnmocked(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname
    if (response.status() >= 400 && /^\/api\/(workshop|me)\//.test(path)) errors.push(`${response.status()} ${path}`)
  })
  return errors
}

/**
 * Wien (active) and Graz with one bay each. The planner answers with the bays of the active site, as the API does.
 * Returns the bodies sent to PATCH /api/me/active-site; `switchStatus` >= 400 makes the switch fail.
 */
async function setupTwoSites(page: Page, switchStatus = 200) {
  await page.addInitScript(() => {
    if (!window.localStorage.getItem('e2e-active-site-id')) window.localStorage.setItem('e2e-active-site-id', 'site-wien')
  })
  const switched: unknown[] = []
  let activeSite = 'site-wien'
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill(
      json([
        { id: 'site-wien', code: 'WIEN', name: 'Wien Workshop' },
        { id: 'site-graz', code: 'GRZ', name: 'Graz Workshop' },
      ]),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/active-site'), async (route) => {
    if (switchStatus >= 400) return route.fulfill(json({ message: 'Forbidden' }, switchStatus))
    switched.push(route.request().postDataJSON())
    activeSite = 'site-graz'
    await page.evaluate(() => window.localStorage.setItem('e2e-active-site-id', 'site-graz'))
    await route.fulfill(json({}))
  })
  const openings = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, isClosed: false, openTime: '07:30', closeTime: '17:00' }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill(
      json({ timezone: 'Europe/Vienna', slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: openings }),
    ),
  )
  const bayOf = () =>
    activeSite === 'site-graz' ? { id: 'bay-demo-1', name: 'Bühne G1' } : { id: 'bay-wien-1', name: 'Bühne W1' }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) =>
    route.fulfill(
      json({
        timezone: 'Europe/Vienna',
        slotMinutes: 60,
        range: { from: '2026-10-12T05:30:00.000Z', to: '2026-10-13T05:30:00.000Z' },
        bays: [{ ...bayOf(), kind: 'OTHER', sortOrder: 1, isActive: true }],
        openings,
        holidays: [],
        employeesAway: [],
        bookings: [],
      }),
    ),
  )
  // A cell link carries no time, so the planner looks up the first free one (AUT-3828).
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner/slots'), (route) =>
    route.fulfill(json({ timezone: 'Europe/Vienna', durationMinutes: 30, slots: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill(json({ mechanics: [], bays: [bayOf()] })),
  )
  return switched
}

test.describe('Workshop capacity week board', () => {
  test('shows bays as rows with free hours and highlights overbooked cells', async ({ page }, testInfo) => {
    const requested: string[] = []
    await setupCapacityRoutes(page, requested)
    const corePage = new AutoCorePage(page, C.page.title)
    await corePage.navigate('/workshop/capacity')

    await expect(page.getByRole('heading', { name: C.page.title, exact: true })).toBeVisible()
    await expect(page.getByRole('rowheader')).toHaveText([C.weekGrid.unassigned, 'Bay 1', 'Bay 2', 'Bay 3', C.weekGrid.total])
    await expect(page.getByText(C.cell.free.replace('{{hours}}', '3 h'), { exact: true })).toBeVisible()
    await expect(page.getByText(C.cell.fullyBooked, { exact: true })).toBeVisible()
    await expect(
      page.getByText(C.cell.overbooked.replace('{{hours}}', '1 h'), { exact: true }),
    ).toBeVisible()
    await expect(page.locator('[data-overbooked="true"]')).toHaveCount(2)

    const chip = page.getByRole('link', { name: /WO-DEMO-101/ })
    await expect(chip).toHaveAttribute('href', '/workshop/orders/demo-101')

    await testInfo.attach('workshop-capacity-week', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('AUT-1905: WHEN a day is above 90 % THEN its total is flagged', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), async (route) => {
      const body = buildWeek('2026-10-12')
      body.days[1] = { ...body.days[1], bookedHours: 28, ...pool(body.days[1].availableHours, 28) }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    })
    const corePage = new AutoCorePage(page, C.page.title)
    await corePage.navigate('/workshop/capacity')

    const cell = page.getByTestId('capacity-totals-row').getByRole('cell').nth(1)
    await expect(cell).toHaveAttribute('data-utilization', 'high')
    await expect(cell).toContainText(C.weekGrid.totalHigh)

    await testInfo.attach('capacity-totals-high-de-desktop', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  for (const width of [1280, 375]) {
    test(`AUT-1903: WHEN mechanics are away or off THEN the day header shows who works and the hours at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const { consoleErrors, failedResponses } = collectFlowErrors(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), async (route) => {
        const body = buildWeek('2026-10-12')
        // Figures derived like the API: free, percent and week totals follow the mechanic hours.
        const staffed = (index: number, available: number, present: number, absent: string[]) => {
          const day = body.days[index]
          body.days[index] = {
            ...day,
            ...pool(available, day.bookedHours),
            isOverbooked: day.bookedHours > available,
            mechanicCount: 3,
            presentMechanicCount: present,
            absentMechanicNames: absent,
          }
        }
        staffed(2, 8, 1, ['Florian Brandl', 'Lukas Hofer'])
        staffed(5, 0, 0, [])
        const weekAvailable = body.days.reduce((sum, day) => sum + day.availableHours, 0)
        body.totals = { ...body.totals, ...pool(weekAvailable, body.totals.bookedHours), freeHours: body.days.reduce((sum, day) => sum + day.freeHours, 0) }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      })
      await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

      const isDayView = width < 1024
      if (isDayView) await page.getByTestId('capacity-day-view').getByRole('button').nth(2).click()
      const staffing = page.getByTestId('capacity-day-staffing')
      if (isDayView) {
        await expect(staffing).toContainText('1 von 3 Mechanikern · 8 h verfügbar')
        await expect(staffing).toContainText('Abwesend: Florian Brandl, Lukas Hofer')
        await page.getByTestId('capacity-day-view').getByRole('button').nth(5).click()
        await expect(staffing).toContainText('Keine Mechaniker · 0 h verfügbar')
      } else {
        await expect(staffing.first()).toContainText('1 von 3 Mechanikern · 8 h verfügbar')
        await expect(staffing.first()).toHaveAttribute('title', 'Abwesend: Florian Brandl, Lukas Hofer')
        await expect(staffing.nth(1)).toContainText('Keine Mechaniker · 0 h verfügbar')
      }
      if (!isDayView) {
        const totals = page.getByTestId('capacity-totals-row').getByRole('cell')
        await expect(totals.nth(2)).toHaveAttribute('data-utilization', 'over')
        await expect(totals.nth(5)).toHaveAttribute('data-utilization', 'over')
        await expect(totals.nth(5)).toContainText(C.cell.overbooked.replace('{{hours}}', '1,5 h'))
      } else {
        await expect(page.getByTestId('capacity-day-total')).toHaveAttribute('data-utilization', 'over')
      }
      expect(consoleErrors).toEqual([])
      expect(failedResponses).toEqual([])

      await testInfo.attach(`capacity-staffing-header-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test(`AUT-2515: WHEN an online request holds a bay THEN the capacity shows it as booked at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      await mockHolidays(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), async (route) => {
        const week = buildWeek('2026-10-12', false)
        week.bays = week.bays.map((bay) => ({
          ...bay,
          days: bay.days.map((day) =>
            bay.name === 'Bay 3' && day.date === '2026-10-16'
              ? {
                  ...day,
                  bookedHours: 2,
                  freeHours: day.capacityHours - 2,
                  orders: [
                    {
                      orderId: 'hold-1',
                      orderNumber: '',
                      status: 'SCHEDULED' as const,
                      occupancyKind: 'ONLINE_HOLD' as const,
                      plate: null,
                      vehicleLabel: null,
                      customerName: null,
                      mechanicName: null,
                      taskTitles: [],
                      plannedLaborHours: 2,
                      plannedHoursSource: 'APPOINTMENT' as const,
                      dayIndex: 1,
                      dayCount: 1,
                      scheduledStartAt: '2026-10-16T07:00:00.000Z',
                      carriedOverFrom: null,
                    },
                  ],
                }
              : day,
          ),
        }))
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(week) })
      })
      await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')
      if (width < 1024) {
        await page.getByRole('button', { name: /Fr\.?,\s+16\./ }).click()
      }
      const hold = page.getByTestId('capacity-chip-online-hold')
      await expect(hold).toHaveText('Online-Reservierung')
      await expect(hold).toBeVisible()
      await testInfo.attach(`capacity-online-hold-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test(`AUT-2153: WHEN a bay has a kind THEN its capacity row shows it after the name at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      await mockHolidays(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), async (route) => {
        const week = buildWeek('2026-10-12', false)
        week.bays = week.bays.map((bay) => (bay.name === 'Bay 2' ? { ...bay, kind: 'ALIGNMENT' as const } : bay))
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(week) })
      })
      await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')
      if (width < 1024) {
        await page.getByRole('button', { name: /Do\.?,\s+15\./ }).click()
        await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Bay 1', 'Bay 2 · Achsmessstand', 'Bay 3'])
      } else {
        await expect(page.getByRole('rowheader')).toHaveText(['Bay 1', 'Bay 2 · Achsmessstand', 'Bay 3', C.weekGrid.total])
      }
      await testInfo.attach(`capacity-bay-kind-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }

  for (const width of [1280, 375]) {
    const narrow = width < 1024
    if (width !== 1280) {
      test(`AUT-2136: WHEN a bay is inactive but still has orders THEN it keeps its own row marked inaktiv at ${width}px`, async ({ page }, testInfo) => {
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))
        page.on('console', (message) => {
          if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
            errors.push(message.text())
          }
        })
        page.on('response', (response) => {
          if (response.status() >= 400 && new URL(response.url()).pathname.startsWith('/api/workshop')) {
            errors.push(`${response.request().method()} ${new URL(response.url()).pathname} ${response.status()}`)
          }
        })
        page.on('requestfailed', (request) => {
          if (new URL(request.url()).pathname.startsWith('/api/workshop')) {
            errors.push(`${request.method()} ${new URL(request.url()).pathname} failed`)
          }
        })
        await page.setViewportSize({ width, height: 812 })
        await mockHolidays(page)
        await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), async (route) => {
          const week = buildWeek('2026-10-12', false)
          // Like the API: a deactivated bay has no capacity, nothing free, never overbooked.
          week.bays = week.bays.map((bay) =>
            bay.name === 'Bay 3'
              ? {
                  ...bay,
                  isActive: false,
                  days: bay.days.map((cell) => ({ ...cell, capacityHours: 0, freeHours: 0, isOverbooked: false })),
                }
              : { ...bay, isActive: true },
          )
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(week) })
        })
        await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')
  
        if (narrow) {
          // Day view: pick Thursday, where Bay 3 carries WO-DEMO-301.
          await page.getByRole('button', { name: /Do\.?,\s+15\./ }).click()
          await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Bay 1', 'Bay 2', `Bay 3 (${C.weekGrid.inactiveBay})`])
        } else {
          await expect(page.getByRole('rowheader')).toHaveText(['Bay 1', 'Bay 2', `Bay 3 (${C.weekGrid.inactiveBay})`, C.weekGrid.total])
        }
        await expect(page.getByRole('link', { name: /WO-DEMO-301/ })).toBeVisible()
        // The inactive bay offers no capacity: no free-hours status in its row.
        const inactiveRow = narrow
          ? page.getByRole('listitem').filter({ hasText: 'Bay 3 (inaktiv)' })
          : page.getByRole('row').filter({ hasText: 'Bay 3 (inaktiv)' })
        await expect(inactiveRow.getByText(/frei/)).toHaveCount(0)
        expect(errors).toEqual([])
        await testInfo.attach(`capacity-inactive-bay-row-de-${width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        })
      })
    }

    if (width !== 1280) {
      test(`AUT-1909: WHEN days are before today THEN they are muted without free hours and today is highlighted at ${width}px`, async ({ page }, testInfo) => {
        const consoleErrors: string[] = []
        const failedResponses: string[] = []
        page.on('console', (msg) => {
          // Resource-load errors of unmocked endpoints are not part of this flow.
          if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) {
            consoleErrors.push(msg.text())
          }
        })
        page.on('response', (res) => {
          if (res.url().includes('/api/workshop/capacity') && res.status() >= 400) failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`)
        })
        await page.setViewportSize({ width, height: 900 })
        await setupCapacityRoutes(page, [], true, [NATIONAL_DAY], '2026-10-14')
        const corePage = new AutoCorePage(page, C.page.title)
        await corePage.navigate('/workshop/capacity')
  
        // mock today is Wed 14.10.: Mon and Tue are past. The phone shows one day: open Monday.
        const isDayView = width < 768
        if (isDayView) await page.getByTestId('capacity-day-view').getByRole('button').first().click()
        const pastCells = page.locator('[data-past="true"]')
        await expect(pastCells).toHaveCount(isDayView ? 3 : 8) // bay cells + the Gesamt footer cells (day view: past day shows no total)
        for (const text of await pastCells.allTextContents()) {
          expect(text).not.toContain(' frei')
          expect(text).not.toMatch(/%/)
        }
        if (isDayView) await expect(page.getByTestId('capacity-day-total')).toHaveCount(0)
        await expect(page.getByText('Vergangen', { exact: true })).toHaveCount(0)
        const todayMarker = page.locator('[data-today="true"]')
        await expect(todayMarker).toHaveCount(1)
        if (!isDayView) await expect(todayMarker).toContainText(C.weekGrid.today)
        expect(consoleErrors).toEqual([])
        expect(failedResponses).toEqual([])
  
        await testInfo.attach(`workshop-capacity-past-days-muted-de-${width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        })
      })
    }
  }

  for (const device of [
    { name: 'tablet-768', viewport: { width: 768, height: 1024 } },
    { name: 'phone-390', viewport: { width: 390, height: 844 } },
  ]) {
    test.describe(`AUT-1912 ${device.name}`, () => {
      test.use({ viewport: device.viewport, hasTouch: true })

      test(`WHEN the week is opened at ${device.name} THEN one day shows without sideways scrolling, full order number and plate, 44px targets`, async ({ page }, testInfo) => {
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))
        page.on('console', (message) => {
          if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
        })
        await setupCapacityRoutes(page, [], true, [NATIONAL_DAY], '2026-10-14')
        await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

        const dayView = page.getByTestId('capacity-day-view')
        await expect(dayView).toBeVisible()
        await expect(page.getByRole('table')).toHaveCount(0)
        // Today (14.10.) is preselected: its orders show untruncated.
        const chip = page.getByRole('link', { name: /WO-DEMO-205/ }).first()
        await expect(chip).toBeVisible()
        for (const text of ['WO-DEMO-205', 'S 666 RT']) {
          const el = chip.getByText(text, { exact: true })
          const clipped = await el.evaluate((node) => node.scrollWidth > node.clientWidth || getComputedStyle(node).textOverflow === 'ellipsis')
          expect(clipped, `${text} is clipped`).toBe(false)
        }
        const overflow = await page.evaluate(() => {
          const root = document.documentElement
          const main = document.querySelector('main')
          return { page: root.scrollWidth - root.clientWidth, main: main ? main.scrollWidth - main.clientWidth : 0 }
        })
        expect(overflow).toEqual({ page: 0, main: 0 })

        for (const button of [
          page.getByRole('button', { name: C.page.previousWeek }),
          page.getByRole('button', { name: C.page.nextWeek }),
          page.getByTestId('capacity-overbooked-info'),
          ...(await dayView.getByRole('button').all()),
        ]) {
          const box = (await button.boundingBox())!
          expect(box.height).toBeGreaterThanOrEqual(43.5)
          expect(box.width).toBeGreaterThanOrEqual(43.5)
        }
        expect(errors).toEqual([])
        await testInfo.attach(`capacity-day-view-de-${device.viewport.width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        })
      })

      if (device.name !== 'tablet-768') {
        test(`WHEN another day is picked at ${device.name} THEN its bays and orders replace the previous day`, async ({ page }, testInfo) => {
          await setupCapacityRoutes(page, [])
          await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')
  
          await expect(page.getByRole('link', { name: /WO-DEMO-201/ })).toHaveCount(0)
          await page.getByRole('button', { name: /Di\.?,\s+13\./ }).click()
          await expect(page.getByRole('button', { name: /Di\.?,\s+13\./ })).toHaveAttribute('aria-pressed', 'true')
          await expect(page.getByRole('link', { name: /WO-DEMO-201/ })).toBeVisible()
          await expect(page.getByRole('link', { name: /WO-DEMO-205/ })).toHaveCount(0)
          await testInfo.attach(`capacity-day-view-other-day-de-${device.viewport.width}`, {
            body: await page.screenshot({ fullPage: true }),
            contentType: 'image/png',
          })
        })
      }

      if (device.name !== 'tablet-768') {
        test(`WHEN a closed day is picked at ${device.name} THEN the closed state is shown`, async ({ page }, testInfo) => {
          await setupCapacityRoutes(page, [])
          await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')
  
          await page.getByRole('button', { name: /So\.?,\s+18\./ }).click()
          await expect(page.getByText('Geschlossen, 1 Auftrag eingeplant', { exact: true })).toBeVisible()
          await testInfo.attach(`capacity-day-view-closed-de-${device.viewport.width}`, {
            body: await page.screenshot({ fullPage: true }),
            contentType: 'image/png',
          })
        })
      }
    })
  }

  for (const device of [
    { name: 'desktop-1280', viewport: { width: 1280, height: 900 }, touch: false },
    { name: 'tablet-768', viewport: { width: 768, height: 1024 }, touch: true },
  ]) {
    test.describe(`AUT-1911 ${device.name}`, () => {
      test.use({ viewport: device.viewport, hasTouch: device.touch })

      test(`WHEN the week is opened at ${device.name} THEN start time, customer, mechanic and first task show without hover and the details open by tap`, async ({ page }, testInfo) => {
        const { consoleErrors, failedResponses } = collectFlowErrors(page)
        await setupCapacityRoutes(page, [], true, [NATIONAL_DAY], '2026-10-12')
        await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

        const chip = page.getByRole('link', { name: /WO-DEMO-101/ }).first()
        await expect(chip).toBeVisible()
        await expect(chip.getByTestId('capacity-chip-customer')).toHaveText('Johanna Huber')
        await expect(chip.getByTestId('capacity-chip-mechanic')).toHaveText('LH')
        await expect(chip.getByTestId('capacity-chip-task')).toHaveText('Kupplung wechseln')
        await expect(chip.getByTestId('capacity-chip-meta')).toContainText(/\d{2}:\d{2}/)
        // Readable on screen, not just in the DOM: the customer keeps a readable width.
        const customer = chip.getByTestId('capacity-chip-customer')
        // The customer may be shortened with an ellipsis, but must keep a readable width (not "J.").
        expect((await customer.boundingBox())!.width).toBeGreaterThanOrEqual(60)

        const trigger = page.getByRole('button', { name: /WO-DEMO-101/ }).first()
        if (device.touch) await trigger.tap()
        else await trigger.click()
        const details = page.getByTestId('capacity-chip-details')
        await expect(details).toBeVisible()
        await expect(details).toContainText('VW Golf · W 123 AB')
        await expect(details).toContainText('Ölwechsel')
        expect(consoleErrors).toEqual([])
        expect(failedResponses).toEqual([])
        await testInfo.attach(`capacity-chip-details-de-${device.viewport.width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        })
      })
    })
  }

  test('WHEN an order is planned on a closed Sunday THEN it is shown in the Sunday column as a conflict', async ({ page }, testInfo) => {
    await setupCapacityRoutes(page, [])
    const corePage = new AutoCorePage(page, C.page.title)
    await corePage.navigate('/workshop/capacity')

    await expect(page.getByRole('link', { name: /WO-DEMO-302/ })).toBeVisible()
    await expect(page.locator('[data-closed-conflict="true"]')).toHaveCount(1)
    await expect(page.getByText(/–\s+So\.?,\s+18\.\s+Okt\.?\s+2026/)).toBeVisible()
    await expect(page.getByText('Geschlossen, 1 Auftrag eingeplant', { exact: true })).toBeVisible()

    await testInfo.attach('workshop-capacity-sunday-conflict-de', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  for (const [width, height] of [[375, 812]] as const) {
    test(`WHEN an order has no positions THEN the chip marks the appointment hours and keeps the plate (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      await setupCapacityRoutes(page, [], true, [NATIONAL_DAY], '2026-10-14')
      const corePage = new AutoCorePage(page, C.page.title)
      await corePage.navigate('/workshop/capacity')

      const appointmentChip = page.getByRole('link', { name: /WO-DEMO-203/ })
      await expect(appointmentChip.getByTestId('capacity-chip-appointment-hours')).toHaveText(C.chip.hoursAppointment)
      await expect(appointmentChip.getByText('L 333 LM')).toBeVisible()
      // The phone shows only today (14.10.), so use an order of that day there.
      const [positionsOrder, positionsPlate] = width === 375 ? [/WO-DEMO-205/, 'S 666 RT'] : [/WO-DEMO-101/, 'W 123 AB']
      const positionsChip = page.getByRole('link', { name: positionsOrder }).first()
      await expect(positionsChip.getByTestId('capacity-chip-appointment-hours')).toHaveCount(0)
      await expect(positionsChip.getByText(positionsPlate)).toBeVisible()

      await testInfo.attach(`capacity-chip-appointment-hours-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }

  for (const width of [1280, 375]) {
    test(`AUT-1910: WHEN another site is chosen THEN only the view changes: week kept, active site untouched at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await page.addInitScript(() => window.localStorage.setItem('e2e-active-site-id', 'site-wien'))
      const patches: string[] = []
      const errors: string[] = []
      page.on('console', (message) => {
        // Resource-load errors of unmocked endpoints are not part of this flow.
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
          errors.push(message.text())
        }
      })
      page.on('response', (res) => {
        const url = res.url()
        if (url.includes('/api/workshop/') && res.status() >= 400) {
          errors.push(`${res.request().method()} ${url} ${res.status()}`)
        }
        if (url.includes('/api/me/') && res.status() >= 400) {
          errors.push(`${res.request().method()} ${url} ${res.status()}`)
        }
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            { id: 'site-wien', code: 'WIEN', name: 'Wien Workshop' },
            { id: 'site-graz', code: 'GRZ', name: 'Graz Workshop' },
          ]),
        }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/active-site'), async (route) => {
        patches.push(route.request().method())
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
      })
      const requested: string[] = []
      await setupCapacityRoutes(page, requested)
      await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

      await page.getByRole('button', { name: C.page.nextWeek }).click()
      await expect.poll(() => requested.some((search) => search.includes('weekStart=2026-10-19'))).toBe(true)

      await expect(page.getByRole('combobox', { name: C.page.switchSite })).toContainText('Wien Workshop')
      await expect(page.getByTestId('capacity-view-site-note')).toHaveCount(0)
      await testInfo.attach(`capacity-site-wien-active-week-next-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })

      await page.getByRole('combobox', { name: C.page.switchSite }).click()
      await page.getByRole('option', { name: 'Graz Workshop' }).click()

      await expect
        .poll(() =>
          requested.some((search) => search.includes('siteId=site-graz') && search.includes('weekStart=2026-10-19')),
        )
        .toBe(true)
      await expect(page).toHaveURL(/siteId=site-graz/)
      await expect(page.getByRole('combobox', { name: C.page.switchSite })).toContainText('Graz Workshop')
      // Week grid on desktop, day view below 1024px.
      await expect(page.getByTestId('capacity-day-view').or(page.getByRole('rowheader').first())).toBeVisible()
      await expect(page.getByRole('link', { name: /WO-DEMO-101/ })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: C.slots.title })).toHaveCount(0)
      await expect(page.getByRole('button', { name: C.page.nextWeek })).toBeEnabled()
      await expect(page.getByTestId('capacity-view-site-note')).toHaveText(
        C.page.viewingOtherSite.replace('{{site}}', 'Graz Workshop').replace('{{active}}', 'Wien Workshop'),
      )
      expect(patches).toEqual([])
      expect(errors).toEqual([])
      await testInfo.attach(`capacity-view-site-graz-week-kept-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }

  for (const width of [1280, 375]) {
    test(`AUT-3823: WHEN "Planen" is used in the Graz view THEN it asks, switches to Graz and opens the planner with that bay at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = collectAllFlowErrorsWithoutUnmocked(page)
      const switched = await setupTwoSites(page)
      await setupCapacityRoutes(page, [])
      await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity?siteId=site-graz')

      const plan = page.getByRole('button', { name: /Bay 1, .* im Planer planen/ }).first()
      expect((await plan.boundingBox())?.height).toBeGreaterThanOrEqual(width < 768 ? 44 : 32)
      await plan.click()

      const question = page.getByRole('alertdialog', { name: C.switchAndPlan.title.replace('{{site}}', 'Graz Workshop') })
      await expect(question).toBeVisible()
      await expectNoPageScroll(page)
      expect(switched).toEqual([])
      await testInfo.attach(`capacity-plan-switch-question-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await question.getByRole('button', { name: C.switchAndPlan.confirm }).click()

      await expect(page).toHaveURL(/\/workshop\/planner\?date=2026-10-12&bayId=bay-demo-1/)
      expect(switched).toEqual([{ siteId: 'site-graz' }])
      const sheet = page.getByRole('dialog')
      await expect(sheet).toContainText('Bühne G1')
      await expect(sheet.getByTestId('planner-unknown-bay')).toHaveCount(0)
      expect(errors).toEqual([])
      await testInfo.attach(`planner-after-switch-graz-bay-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`AUT-3823: WHEN the planner link names a bay of another site THEN a hint says so at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = collectAllFlowErrorsWithoutUnmocked(page)
      await setupTwoSites(page)
      await new AutoCorePage(page, DE_WORKSHOP.planner.title).navigate(
        '/workshop/planner?date=2026-10-12&bayId=bay-of-another-site&action=create',
      )

      const hint = page.getByTestId('planner-unknown-bay')
      await expect(hint).toContainText(DE_WORKSHOP.planner.createSheet.unknownBayDescription.replace('{{site}}', 'Wien Workshop'))
      await expect(page.getByRole('dialog')).toContainText(DE_WORKSHOP.planner.createSheet.selectBay)
      await expectNoPageScroll(page)
      expect(errors).toEqual([])
      await testInfo.attach(`planner-unknown-bay-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('AUT-3823: WHEN the switch is declined THEN the Graz view stays and the active site is not changed', async ({ page }, testInfo) => {
    const switched = await setupTwoSites(page)
    await setupCapacityRoutes(page, [])
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity?siteId=site-graz')

    await page.getByRole('button', { name: /Bay 1, .* im Planer planen/ }).first().click()
    await page.getByRole('button', { name: C.switchAndPlan.cancel }).click()

    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page).toHaveURL(/\/workshop\/capacity\?siteId=site-graz$/)
    expect(switched).toEqual([])
    await testInfo.attach('capacity-plan-switch-declined-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-3823: WHEN the switch fails THEN an error shows and no planner opens', async ({ page }, testInfo) => {
    await setupTwoSites(page, 403)
    await setupCapacityRoutes(page, [])
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity?siteId=site-graz')

    await page.getByRole('button', { name: /Bay 1, .* im Planer planen/ }).first().click()
    await page.getByRole('button', { name: C.switchAndPlan.confirm }).click()

    await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1')
    await expect(page).toHaveURL(/\/workshop\/capacity\?siteId=site-graz$/)
    await testInfo.attach('capacity-plan-switch-failed-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-1908: WHEN next week is opened, an order chip visited and back/reload used THEN the week stays in the URL', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = collectFlowErrors(page)
    await setupCapacityRoutes(page, [])
    const corePage = new AutoCorePage(page, C.page.title)
    await corePage.navigate('/workshop/capacity')

    await page.getByRole('button', { name: C.page.nextWeek }).click()
    await expect(page).toHaveURL(/\/workshop\/capacity\?week=2026-10-19$/)
    await expect(page.getByText(/19\.\s+Okt\.?\s+2026\s+–/)).toBeVisible()

    await page.getByRole('link', { name: /WO-DEMO-101/ }).first().click()
    await expect(page).toHaveURL(/\/workshop\/orders\/demo-101/)
    await page.goBack()
    await expect(page).toHaveURL(/\?week=2026-10-19$/)
    await expect(page.getByText(/19\.\s+Okt\.?\s+2026\s+–/)).toBeVisible()

    await page.reload()
    await expect(page.getByText(/19\.\s+Okt\.?\s+2026\s+–/)).toBeVisible()
    await expect(page.getByRole('heading', { name: C.page.title, exact: true })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: /Mo\.?,?\s+19\.\s+Okt/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /WO-DEMO-101/ })).toBeVisible()
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])

    await testInfo.attach('capacity-week-kept-after-back-reload-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-1908: WHEN a date is typed in the jump field THEN the week of that date is shown (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { consoleErrors, failedResponses } = collectFlowErrors(page)
    const requested: string[] = []
    await setupCapacityRoutes(page, requested)
    const corePage = new AutoCorePage(page, C.page.title)
    await corePage.navigate('/workshop/capacity')

    await test.step('day total and week total fit at 375px', async () => {
      await expect(page.getByTestId('capacity-week-total')).toBeVisible()
      await expect(page.getByTestId('capacity-day-total')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await testInfo.attach('capacity-totals-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    await test.step('a typed date jumps to that week', async () => {
      const jump = page.getByTestId('capacity-jump-date')
      await jump.fill('02.12.2026')
      await expect(page).toHaveURL(/\?week=2026-11-30$/)
      await expect(page.getByText(/30\.\s+Nov\.?\s+2026\s+–/)).toBeVisible()
      await expect.poll(() => requested.some((search) => search.includes('weekStart=2026-11-30'))).toBe(true)
      expect((await jump.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      expect(consoleErrors).toEqual([])
      expect(failedResponses).toEqual([])

      await testInfo.attach('capacity-jump-to-date-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
})

test.describe('AUT-1904 capacity by mechanic', () => {
  const M = C.cell
  const errorsOf = (page: Page) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        errors.push(message.text())
      }
    })
    page.on('response', (response) => {
      if (response.status() >= 400 && new URL(response.url()).pathname.startsWith('/api/workshop')) {
        errors.push(`${response.request().method()} ${new URL(response.url()).pathname} ${response.status()}`)
      }
    })
    return errors
  }

  for (const width of [375]) {
    test(`WHEN the view is switched to mechanics THEN booked/available hours, leave and the row without mechanic show at ${width}px`, async ({ page }, testInfo) => {
      const errors = errorsOf(page)
      await page.setViewportSize({ width, height: 812 })
      await setupCapacityRoutes(page, [])
      await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')
      // Below 1024px the bay view is the day view; the grid only exists from there up.
      await expect(page.getByTestId(width === 375 ? 'capacity-day-view' : 'capacity-unassigned-row')).toBeVisible()

      const toggle = page.getByRole('radio', { name: DE_WORKSHOP.board.viewMode.byMechanic })
      expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(width === 375 ? 44 : 30)
      await toggle.click()

      await expect(page).toHaveURL(/[?&]view=mechanic/)
      await expect(page.getByRole('rowheader')).toHaveText(['Lukas Hofer', 'Florian Brandl', C.weekGrid.unassignedMechanic])
      await expect(page.getByText('6 h / 8 h', { exact: true })).toBeVisible()
      await expect(page.getByText(M.free.replace('{{hours}}', '2 h'), { exact: true }).first()).toBeVisible()
      // Lukas Tue + Wed, Florian the whole week.
      await expect(page.locator('[data-absence="LEAVE"]')).toHaveCount(9)
      await expect(page.locator('[data-absence="LEAVE"]').first()).toContainText(M.absence.LEAVE)
      await expect(
        page.getByTestId('capacity-no-mechanic-row').getByRole('link', { name: /WO-DEMO-901/ }),
      ).toBeVisible()
      await expectNoPageScroll(page)
      expect(errors).toEqual([])

      await testInfo.attach(`capacity-mechanic-view-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }

  test('AUT-3833 WHEN a mechanic is overbooked THEN the day header says so and leads to that day in the mechanic view (375px)', async ({ page }, testInfo) => {
    const errors = errorsOf(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockHolidays(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), async (route) => {
      const week = buildWeek('2026-10-12', true, '2026-10-12')
      const thursday = week.mechanics[0]!.days[3]!
      Object.assign(thursday, { capacityHours: 6, bookedHours: 11, freeHours: 0, isOverbooked: true, overloadHours: 5 })
      thursday.orders = [{ ...MECHANIC_ORDER, plannedLaborHours: 11 }]
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(week) })
    })
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity?week=2026-10-12')

    const dayView = page.getByTestId('capacity-day-view')
    await dayView.getByRole('button', { name: /15\. Okt/ }).click()
    const hint = dayView.getByRole('link', { name: C.conflicts.mechanicsOverbooked_one.replace('{{count}}', '1') })
    await expect.poll(async () => Math.round((await hint.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await hint.click()

    await expect(page).toHaveURL(/week=2026-10-12&view=mechanic&day=2026-10-15/)
    await expect(page.locator('th[data-target-day]')).toBeInViewport({ ratio: 1 })
    await expect(page.getByText('11 h / 6 h', { exact: true })).toBeInViewport()
    await expectNoPageScroll(page)
    expect(errors).toEqual([])

    await testInfo.attach('capacity-overbooked-mechanic-target-day-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-3748 WHEN an order is split between mechanics THEN each row shows its own hours and task', async ({ page }, testInfo) => {
    const errors = errorsOf(page)
    await setupCapacityRoutes(page, [])
    // Registered later, so it wins over the default capacity mock.
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), (route) => {
      const week = buildWeek('2026-10-12')
      const shares = [
        { hours: 5, task: 'Bremsen erneuern' },
        { hours: 4, task: 'Kupplung wechseln' },
      ]
      shares.forEach(({ hours, task }, index) => {
        const monday = week.mechanics[index].days[0]
        Object.assign(monday, {
          capacityHours: 8,
          bookedHours: hours,
          freeHours: 8 - hours,
          isOverbooked: false,
          absence: null,
          orders: [{ ...MECHANIC_ORDER, mechanicName: week.mechanics[index].name, taskTitles: [task], plannedLaborHours: hours }],
        })
      })
      return route.fulfill({ json: week })
    })
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity?view=mechanic')

    const grid = page.getByTestId('capacity-mechanic-grid')
    for (const [name, booked, hours, task] of [
      ['Lukas Hofer', '5 h / 8 h', '5 h', 'Bremsen erneuern'],
      ['Florian Brandl', '4 h / 8 h', '4 h', 'Kupplung wechseln'],
    ]) {
      const row = grid.getByRole('row').filter({ hasText: name })
      await expect(row.getByText(booked, { exact: true })).toBeVisible()
      await expect(row.getByRole('link', { name: /WO-DEMO-M1/ }).getByText(hours, { exact: true })).toBeVisible()
      await expect(row.getByTestId('capacity-chip-task')).toHaveText(task)
    }
    expect(errors).toEqual([])
    await testInfo.attach('aut-3748-capacity-split-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN the URL carries view=mechanic THEN the mechanic view opens directly and back to bays clears it', async ({ page }, testInfo) => {
    await setupCapacityRoutes(page, [])
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity?view=mechanic')

    await expect(page.getByTestId('capacity-mechanic-grid')).toBeVisible()
    // Only the two views this page has: bay first, then mechanic.
    // By name: the slot search has radios of its own (morning, afternoon).
    const viewModes = new RegExp(`^(${Object.values(DE_WORKSHOP.board.viewMode).join('|')})$`)
    await expect(page.getByRole('radio', { name: viewModes })).toHaveText([
      DE_WORKSHOP.board.viewMode.byBay,
      DE_WORKSHOP.board.viewMode.byMechanic,
    ])
    await page.getByRole('radio', { name: DE_WORKSHOP.board.viewMode.byBay }).click()
    await expect(page).not.toHaveURL(/view=/)
    await expect(page.getByRole('rowheader')).toHaveText([C.weekGrid.unassigned, 'Bay 1', 'Bay 2', 'Bay 3', C.weekGrid.total])

    await testInfo.attach('capacity-bay-view-restored-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the capacity request fails THEN the error state with retry replaces the grid', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) }),
    )
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity?view=mechanic')

    await expect(page.getByRole('alert').filter({ hasText: C.page.loadError })).toBeVisible()
    await expect(page.getByTestId('capacity-mechanic-grid')).toHaveCount(0)
    await testInfo.attach('capacity-mechanic-view-error-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

const S = C.slots

const FREE_SLOTS = {
  timezone: 'Europe/Vienna',
  durationMinutes: 180,
  workdayMinutes: 570,
  slots: [
    { bayId: 'bay-demo-2', bayName: 'Bay 2', startAt: '2026-12-08T07:00:00.000Z', endAt: '2026-12-08T10:00:00.000Z' },
    { bayId: 'bay-demo-1', bayName: 'Bay 1', startAt: '2026-12-08T10:00:00.000Z', endAt: '2026-12-08T13:00:00.000Z' },
    { bayId: 'bay-demo-1', bayName: 'Bay 1', startAt: '2026-12-09T07:00:00.000Z', endAt: '2026-12-09T10:00:00.000Z' },
  ],
}

async function setupSlotRoutes(page: Page, requestedUrls: string[], body: unknown = FREE_SLOTS, status = 200) {
  await setupCapacityRoutes(page, [])
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner/slots'), async (route) => {
    requestedUrls.push(new URL(route.request().url()).search)
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function setupPlannerRoutes(page: Page) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ timezone: 'Europe/Vienna', slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: [] }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          timezone: 'Europe/Vienna',
          slotMinutes: 60,
          range: { from: '2026-12-07T23:00:00.000Z', to: '2026-12-08T23:00:00.000Z' },
          bays: [
            { id: 'bay-demo-1', name: 'Bay 1', sortOrder: 1 },
            { id: 'bay-demo-2', name: 'Bay 2', sortOrder: 2 },
          ],
          openings: [],
          holidays: [],
          employeesAway: [],
          bookings: [],
        }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ mechanics: [], bays: [] }) }),
    )
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('AUT-1906 free slot search', () => {
  test('WHEN a slot is clicked THEN the planner opens the create sheet with bay prefilled', async ({ page }, testInfo) => {
    const requested: string[] = []
    await setupSlotRoutes(page, requested)
    await setupPlannerRoutes(page)
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

    await test.step('3 h search lists the next free slots with day, time and bay', async () => {
      await page.getByLabel(S.hours).fill('3')
      await page.getByRole('button', { name: S.search }).click()

      await expect(page.getByTestId('free-slot-results').getByRole('link')).toHaveCount(3)
      await expect(page.getByRole('link', { name: /8\. Dez.*08:00–11:00/ })).toContainText('Bay 2')
      expect(requested[0]).toContain('durationMinutes=180')
      await attach(page, testInfo, 'free-slots-results-de-1280')
    })

    await test.step('a slot click opens the planner create sheet with the bay prefilled', async () => {
      await page.getByRole('button', { name: S.search }).click()
      await page.getByRole('link', { name: /8\. Dez.*08:00–11:00/ }).click()

      await expect(page).toHaveURL(/\/workshop\/planner\?date=2026-12-08/)
      const sheet = page.getByRole('dialog')
      await expect(sheet).toBeVisible()
      await expect(sheet.getByRole('combobox').filter({ hasText: 'Bay 2' })).toBeVisible()
      await attach(page, testInfo, 'free-slots-planner-prefilled-de-1280')
    })
  })

  test('WHEN the duration changes after a search THEN the hits follow it and the planner gets the new end', async ({ page }, testInfo) => {
    const errors = collectAllFlowErrorsWithoutUnmocked(page)
    const requested: string[] = []
    await setupSlotRoutes(page, requested)
    await setupPlannerRoutes(page)
    await page.route(
      (url) => url.pathname.endsWith('/api/workshop/planner/slots') && url.searchParams.get('durationMinutes') === '360',
      (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...FREE_SLOTS, durationMinutes: 360, slots: [{ ...FREE_SLOTS.slots[0], endAt: '2026-12-08T13:00:00.000Z' }] }),
        }),
    )
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')
    await page.getByRole('button', { name: S.search }).click()
    await expect(page.getByTestId('free-slot-results').getByRole('link')).toHaveCount(3)

    await page.getByLabel(S.hours).fill('6')
    const link = page.getByRole('link', { name: /8\. Dez.*08:00–14:00/ })
    await expect(link).toBeVisible()
    await expect(page.getByTestId('free-slot-results').getByRole('link')).toHaveCount(1)
    await attach(page, testInfo, 'free-slots-duration-changed-de-1280')

    await link.click()
    await expect(page).toHaveURL(/end=2026-12-08T13%3A00%3A00\.000Z/)
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('WHEN no slot is free THEN the empty state is shown', async ({ page }, testInfo) => {
    await setupSlotRoutes(page, [], { ...FREE_SLOTS, slots: [] })
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')
    await page.getByRole('button', { name: S.search }).click()

    await expect(page.getByText(S.empty)).toBeVisible()
    await attach(page, testInfo, 'free-slots-empty-de-1280')
  })

  test('WHEN the search fails THEN an error is shown', async ({ page }, testInfo) => {
    await setupSlotRoutes(page, [], { message: 'boom' }, 500)
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')
    await page.getByRole('button', { name: S.search }).click()

    await expect(page.getByRole('alert').filter({ hasText: S.error })).toBeVisible()
    await attach(page, testInfo, 'free-slots-error-de-1280')
  })

  test('WHEN the Cmd+K link is opened THEN the 3 h search runs at once', async ({ page }, testInfo) => {
    const requested: string[] = []
    await setupSlotRoutes(page, requested)
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity?action=find-slot&hours=3')

    await expect(page.getByTestId('free-slot-results')).toBeVisible()
    expect(requested[0]).toContain('durationMinutes=180')
    await attach(page, testInfo, 'free-slots-cmdk-de-1280')
  })

  test.describe('at 375px', () => {
    test.use({ viewport: { width: 375, height: 667 } })

    test('WHEN a filtered search is left and reloaded on a phone THEN it is still there and fits the screen', async ({ page }, testInfo) => {
      const errors = collectAllFlowErrors(page)
      const requested: string[] = []
      await setupShellRoutes(page)
      await setupSlotRoutes(page, requested, { ...FREE_SLOTS, hasMore: true })
      await setupPlannerRoutes(page)
      await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

      // Wednesday morning, 2 h: two chips and "search".
      await page.getByLabel(S.hours).fill('2')
      await page.getByRole('button', { name: S.weekday['3'], exact: true }).click()
      await page.getByRole('radio', { name: S.morning }).click()
      await page.getByRole('button', { name: S.search }).click()

      const link = page.getByRole('link', { name: /8\. Dez.*08:00–11:00/ })
      await expect(link).toBeVisible()
      expect(requested[0]).toContain('durationMinutes=120')
      expect(requested[0]).toContain('timeOfDay=morning')
      expect(requested[0]).toContain('weekdays=3')

      await link.click()
      await expect(page).toHaveURL(/\/workshop\/planner/)
      await page.goBack()
      await expect(link).toBeVisible()
      await page.reload()
      await expect(link).toBeVisible()
      await expect(page.getByLabel(S.hours)).toHaveValue('2')
      await expect(page.getByRole('radio', { name: S.morning })).toBeChecked()

      for (const target of [
        link,
        page.getByRole('button', { name: S.search }),
        page.getByRole('radio', { name: S.morning }),
        page.getByRole('button', { name: S.weekday['3'], exact: true }),
        page.getByRole('button', { name: S.more }),
      ]) {
        await expect.poll(async () => Math.round((await target.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
        await expect.poll(async () => Math.round((await target.boundingBox())?.width ?? 0)).toBeGreaterThanOrEqual(44)
      }
      await expectNoPageScroll(page)
      // The shot shows the chips together with the restored hits.
      await page.getByRole('radio', { name: S.morning }).evaluate((chip) => chip.scrollIntoView({ block: 'center' }))
      await attach(page, testInfo, 'free-slots-filtered-restored-de-375')

      await page.getByRole('button', { name: S.more }).click()
      await expect.poll(() => requested.at(-1)).toContain('after=2026-12-09')
      expect(errors).toEqual([])
    })

    test('WHEN 10 h are searched and a multi-day proposal is tapped THEN the planner sheet holds both days', async ({ page }, testInfo) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text())
      })
      page.on('response', (response) => {
        if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
      })
      const requested: string[] = []
      await setupSlotRoutes(page, requested, {
        ...FREE_SLOTS,
        durationMinutes: 600,
        slots: [
          { bayId: 'bay-demo-1', bayName: 'Bay 1', startAt: '2026-12-07T06:30:00.000Z', endAt: '2026-12-08T07:00:00.000Z' },
        ],
      })
      await setupPlannerRoutes(page)
      await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')
      await page.getByLabel(S.hours).fill('10')
      await page.getByRole('button', { name: S.search }).click()

      const link = page.getByRole('link', { name: /7\. Dez.*07:30 bis .*8\. Dez.*08:00/ })
      await expect(link).toBeVisible()
      expect(requested[0]).toContain('multiDay=true')
      await expectNoPageScroll(page)
      await link.click()

      const sheet = page.getByRole('dialog')
      await expect(sheet.locator('#planner-start')).toHaveValue('07.12.2026')
      await expect(sheet.locator('#planner-end')).toHaveValue('08.12.2026')
      expect(errors).toEqual([])
      await attach(page, testInfo, 'free-slots-multi-day-planner-de-375')
    })
  })
})

// The order detail answers in the API's own snake_case shape (AUT-3822).
const MOVE_ORDER = {
  id: 'demo-202',
  bay_id: 'bay-demo-2',
  scheduled_start_at: '2026-10-13T07:00:00.000Z',
  scheduled_end_at: '2026-10-13T10:30:00.000Z',
}

// WO-DEMO-206 starts on 13.10. but is carried over into today's (14.10.) cell of Bay 3.
const CARRIED_ORDER = {
  id: 'demo-206',
  bay_id: 'bay-demo-3',
  scheduled_start_at: '2026-10-13T06:00:00.000Z',
  scheduled_end_at: '2026-10-13T07:00:00.000Z',
}

const MOVE_ORDERS: Record<string, typeof MOVE_ORDER> = { [MOVE_ORDER.id]: MOVE_ORDER, [CARRIED_ORDER.id]: CARRIED_ORDER }
const BAY_NAMES: Record<string, string> = { 'bay-demo-1': 'Bay 1', 'bay-demo-2': 'Bay 2', 'bay-demo-3': 'Bay 3' }

/** The demo week after the PATCH: the order sits in the target bay on the target day. */
function applyMove(source: DemoOrders, orderId: string, patch: { bayId: string; scheduledStartAt: string }): DemoOrders {
  const next: DemoOrders = JSON.parse(JSON.stringify(source))
  let moved: DemoOrder | undefined
  for (const byDay of Object.values(next)) {
    for (const [date, orders] of Object.entries(byDay)) {
      const found = orders.find((order) => order.id === orderId)
      if (found) {
        moved = found
        byDay[date] = orders.filter((order) => order !== found)
      }
    }
  }
  if (!moved) return next
  const date = patch.scheduledStartAt.slice(0, 10)
  const bay = BAY_NAMES[patch.bayId]
  next[bay][date] = [...(next[bay][date] ?? []), { ...moved, start: patch.scheduledStartAt, carriedOverFrom: undefined }]
  return next
}

async function setupMoveRoutes(page: Page, patches: Record<string, unknown>[], patchStatus = 200) {
  let source: DemoOrders = DEMO_ORDERS
  // Today is the Sunday before the week so no move lands on "today" (which would clamp the start to the real clock).
  await setupCapacityRoutes(page, [], true, undefined, '2026-10-11', () => source)
  await page.route(/\/api\/workshop\/orders\/demo-\d+(\?.*)?$/, async (route) => {
    const orderId = new URL(route.request().url()).pathname.split('/').pop() ?? ''
    const order = MOVE_ORDERS[orderId]
    if (route.request().method() === 'PATCH') {
      const patch = route.request().postDataJSON()
      patches.push(patch)
      if (patchStatus === 200) source = applyMove(source, orderId, patch)
      await route.fulfill({
        status: patchStatus,
        contentType: 'application/json',
        body: JSON.stringify(patchStatus === 200 ? { ...order, ...patch } : { message: 'Bay is occupied' }),
      })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
  })
}

/** The app shell asks for sites and saved views; answer them so flow-error checks see only this flow. */
async function setupShellRoutes(page: Page) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
}

/** Waits until the newest sonner toast is fully faded in, so a screenshot shows it. */
async function expectToastShown(page: Page, text: string) {
  const toast = page.locator('[data-sonner-toast][data-visible="true"]').filter({ hasText: text })
  await expect(toast).toBeVisible()
  await expect(toast).toHaveCSS('opacity', '1')
  await toast.scrollIntoViewIfNeeded()
}

test.describe('AUT-1907 capacity cells lead somewhere', () => {
  test('WHEN a free cell is clicked THEN the planner opens on that day with the bay preselected', async ({ page }, testInfo) => {
    const errors = collectAllFlowErrors(page)
    await setupShellRoutes(page)
    await setupSlotRoutes(page, [], { ...FREE_SLOTS, slots: [] })
    await setupPlannerRoutes(page)
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

    // The planner takes ?action=create out of the URL as soon as it has opened the sheet: listen before the click.
    const opened = page.waitForURL(/\/workshop\/planner\?date=2026-10-15&bayId=bay-demo-1&action=create/, { waitUntil: 'commit' })
    await page.getByRole('link', { name: /Bay 1, .*15\. Okt.* im Planer planen/ }).click()

    await opened
    await expect(page).toHaveURL(/\/workshop\/planner/)
    const sheet = page.getByRole('dialog')
    await expect(sheet).toBeVisible()
    await expect(sheet.getByRole('combobox').filter({ hasText: 'Bay 1' })).toBeVisible()
    await attach(page, testInfo, 'capacity-free-cell-planner-de-1280')
    expect(errors).toEqual([])
  })

  test('WHEN a cell is overbooked THEN it names the bays with room the same day', async ({ page }, testInfo) => {
    await setupCapacityRoutes(page, [])
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

    const hint = page.getByTestId('capacity-space-hint')
    await expect(hint).toHaveCount(1)
    await expect(hint).toHaveText(C.cell.spaceHint.replace('{{bays}}', 'Bay 3 (9,5 h), Bay 1 (3,5 h)'))
    await hint.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'capacity-overbooked-space-hint-de-1280')
  })

  type MoveScenario = { pick: { name: string | RegExp }; patch: Record<string, string>; cell: RegExp }

  async function moveWhere(page: Page, scenario: MoveScenario, onMenuOpen?: () => Promise<void>) {
    const errors = collectAllFlowErrors(page)
    await setupShellRoutes(page)
    const patches: Record<string, unknown>[] = []
    await setupMoveRoutes(page, patches)
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

    await page.getByRole('button', { name: 'WO-DEMO-202 verschieben' }).click()
    await expect(page.getByRole('menuitem', { name: 'Bay 3' })).toBeVisible()
    await onMenuOpen?.()
    await page.getByRole('menuitem', scenario.pick).click()

    await expect(page.getByRole('cell', { name: scenario.cell }).getByRole('link', { name: /WO-DEMO-202/ })).toBeVisible()
    await expectToastShown(page, C.move.done)
    expect(patches).toHaveLength(1)
    expect(patches[0]).toMatchObject(scenario.patch)
    return errors
  }

  test('WHEN a move target bay is chosen from the menu THEN the order is patched to that bay and the week shows it there', async ({ page }, testInfo) => {
    const errors = await moveWhere(
      page,
      {
        pick: { name: 'Bay 3' },
        patch: { bayId: 'bay-demo-3', scheduledStartAt: MOVE_ORDER.scheduled_start_at, scheduledEndAt: MOVE_ORDER.scheduled_end_at },
        cell: /Bay 3, Di\., 13\. Okt/,
      },
      () => attach(page, testInfo, 'capacity-move-menu-open-de-1280'),
    )
    await attach(page, testInfo, 'capacity-move-to-bay-done-de-1280')
    expect(errors).toEqual([])
  })

  test('WHEN a move target day is chosen THEN start and end shift by whole days and the week shows it there', async ({ page }, testInfo) => {
    const errors = await moveWhere(page, {
      pick: { name: /Mo\., 12\. Okt/ },
      patch: {
        bayId: MOVE_ORDER.bay_id,
        scheduledStartAt: MOVE_ORDER.scheduled_start_at.replace('-13T', '-12T'),
        scheduledEndAt: MOVE_ORDER.scheduled_end_at.replace('-13T', '-12T'),
      },
      cell: /Bay 2, Mo\., 12\. Okt/,
    })
    await attach(page, testInfo, 'capacity-move-to-day-done-de-1280')
    expect(errors).toEqual([])
  })

  test('WHEN a carried-over order is moved THEN the shift is measured from its own start day', async ({ page }, testInfo) => {
    const patches: Record<string, unknown>[] = []
    await setupMoveRoutes(page, patches)
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

    // WO-DEMO-206 starts 13.10. but is shown on Wed 14.10.; "Fr., 16. Okt." must become 16.10., not 15.10.
    await page.getByRole('button', { name: 'WO-DEMO-206 verschieben' }).click()
    await page.getByRole('menuitem', { name: /Fr\., 16\. Okt/ }).click()
    await expect(page.getByRole('cell', { name: /Bay 3, Fr\., 16\. Okt/ }).getByRole('link', { name: /WO-DEMO-206/ })).toBeVisible()
    await page.getByRole('cell', { name: /Bay 3, Fr\., 16\. Okt/ }).scrollIntoViewIfNeeded()
    expect(patches[0]).toMatchObject({ bayId: 'bay-demo-3', scheduledStartAt: '2026-10-16T06:00:00.000Z' })
    await attach(page, testInfo, 'capacity-move-carried-over-day-de-1280')
  })

  test('WHEN a carried-over order is moved to another bay THEN it lands on the day of its cell', async ({ page }, testInfo) => {
    const patches: Record<string, unknown>[] = []
    await setupMoveRoutes(page, patches)
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

    // WO-DEMO-206 starts 13.10. but is shown on Wed 14.10.: the bay offered for 14.10. must also mean 14.10.
    await page.getByRole('button', { name: 'WO-DEMO-206 verschieben' }).click()
    await page.getByRole('menuitem', { name: 'Bay 1' }).click()
    await expect(page.getByRole('cell', { name: /Bay 1, Mi\., 14\. Okt/ }).getByRole('link', { name: /WO-DEMO-206/ })).toBeVisible()
    await page.getByRole('cell', { name: /Bay 1, Mi\., 14\. Okt/ }).scrollIntoViewIfNeeded()
    expect(patches[0]).toMatchObject({ bayId: 'bay-demo-1', scheduledStartAt: '2026-10-14T06:00:00.000Z' })
    await attach(page, testInfo, 'capacity-move-carried-over-bay-de-1280')
  })

  test('WHEN the move is refused THEN an error is shown', async ({ page }, testInfo) => {
    const patches: Record<string, unknown>[] = []
    await setupMoveRoutes(page, patches, 409)
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

    await page.getByRole('button', { name: 'WO-DEMO-202 verschieben' }).click()
    await page.getByRole('menuitem', { name: 'Bay 3' }).click()

    await expectToastShown(page, C.move.occupied)
    // The move was really sent with the order's own times; only the API refused it (AUT-3822).
    expect(patches[0]).toMatchObject({ bayId: 'bay-demo-3', scheduledStartAt: MOVE_ORDER.scheduled_start_at })
    await expect(page.getByRole('cell', { name: /Bay 2, Di\., 13\. Okt/ }).getByRole('link', { name: /WO-DEMO-202/ })).toBeVisible()
    await attach(page, testInfo, 'capacity-move-failed-de-1280')
  })

  test('WHEN opened on a phone THEN the move menu and plan link have 44px targets', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await setupMoveRoutes(page, [])
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

    // The phone layout shows one day at a time.
    await page.getByRole('button', { name: /Di\., 13\. Okt/ }).click()
    const trigger = page.getByRole('button', { name: 'WO-DEMO-202 verschieben' })
    await trigger.scrollIntoViewIfNeeded()
    expect((await trigger.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    const planLink = page.getByRole('link', { name: /Bay 1, .*13\. Okt.* im Planer planen/ })
    expect((await planLink.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await trigger.click()
    const item = page.getByRole('menuitem', { name: 'Bay 3' })
    await expect(item).toBeVisible()
    expect((await item.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await attach(page, testInfo, 'capacity-move-menu-open-de-375')
  })
})

test.describe('Workshop capacity: missing holidays hint (AUT-1913)', () => {
  function collectErrors(page: Page): string[] {
    const errors: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`)
    })
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('response', (response) => {
      if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
    })
    return errors
  }

  async function mockShell(page: Page) {
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  }

  for (const width of [375]) {
    test(`WHEN the week year has no holidays THEN the hint with the setup link shows at ${width}px`, async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      await page.setViewportSize({ width, height: 812 })
      await mockShell(page)
      await setupCapacityRoutes(page, [], true, [])
      await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

      const hint = page.getByTestId('holidays-missing')
      await expect(hint).toContainText('Keine Feiertage für 2026')
      // AUT-2522: one short line; the consequence sits behind the info icon.
      await expect(hint).not.toContainText('Öffnungstage')
      await expect(hint.getByRole('button', { name: 'Was bedeutet das?' })).toBeVisible()
      const link = hint.getByRole('link', { name: 'Feiertage einrichten' })
      await expect(link).toHaveAttribute('href', '/settings/hours')
      expect((await link.boundingBox())!.height, 'link height').toBeGreaterThanOrEqual(44)
      await testInfo.attach(`capacity-holidays-missing-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors, 'console and network errors').toEqual([])
    })
  }
})

test.describe('AUT-2522: capacity shows the week total once', () => {
  for (const { width, height } of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ]) {
    test(`WHEN the capacity is loaded THEN the week total stands once, not per column or row (de, ${width})`, async ({ page }, testInfo) => {
      const { consoleErrors, failedResponses } = collectFlowErrors(page)
      await page.setViewportSize({ width, height })
      await setupCapacityRoutes(page, [])
      await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

      await expect(page.getByTestId('capacity-week-total')).toHaveCount(1)
      await expect(page.getByTestId('capacity-week-total')).toBeVisible()
      // The per-day staffing value ("x von y Mechanikern · h verfügbar") stays by PP decision: one value per day, not repeated text.
      await testInfo.attach(`capacity-week-total-once-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(consoleErrors).toEqual([])
      expect(failedResponses).toEqual([])
    })
  }
})

test.describe('AUT-3828 planning from a capacity cell', () => {
  // Bay 1 on Monday of the demo week is booked in the morning; the server answers with the first free time after it.
  const CELL_DAY = '2026-10-12'
  const FIRST_FREE = { bayId: 'bay-demo-1', bayName: 'Bay 1', startAt: '2026-10-12T11:00:00.000Z', endAt: '2026-10-12T11:30:00.000Z' }
  const P = DE_WORKSHOP.planner

  async function planFromCell(page: Page) {
    const requested: string[] = []
    await setupShellRoutes(page)
    await setupSlotRoutes(page, requested, { ...FREE_SLOTS, durationMinutes: 30, slots: [FIRST_FREE] })
    await setupPlannerRoutes(page)
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')
    await page.locator(`a[href*="date=${CELL_DAY}"][href*="bayId=bay-demo-1"]`).filter({ visible: true }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('combobox').filter({ hasText: 'Bay 1' })).toBeVisible()
    return { sheet, requested }
  }

  // Empty and failed lookups are component tests: usePlannerFreeTimeSuggestion.test.ts.
  test('WHEN "Planen" is clicked in a cell THEN day, bay and first free time are set without an error at 375px', async ({ page }, testInfo) => {
    const errors = collectAllFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const { sheet, requested } = await planFromCell(page)

    await expect(sheet.locator('#planner-start')).toHaveValue('12.10.2026')
    await expect(sheet.locator('#planner-start-time')).toHaveValue('13:00')
    await expect(sheet.locator('#planner-end-time')).toHaveValue('13:30')
    await expect.poll(() => requested[0]).toContain(`fromDate=${CELL_DAY}`)
    await expect.poll(() => requested[0]).toContain('bayId=bay-demo-1')
    await expect(sheet.getByTestId('disabled-reason').filter({ visible: true })).toHaveText(P.createSheet.reason.vehicle)
    await expect(sheet.getByText(P.createSheet.reason.window)).toHaveCount(0)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'capacity-plan-prefilled-de-375')

    const twoHours = sheet.getByRole('button', { name: P.createSheet.durationHours.replace('{{hours}}', '2'), exact: true })
    await expect(twoHours).toBeEnabled()
    await twoHours.click()
    await expect(sheet.locator('#planner-end-time')).toHaveValue('15:00')
  })
})

const OPEN_NUMBERS = ['WO-DEMO-063', 'WO-DEMO-064', 'WO-DEMO-069', 'WO-DEMO-070', 'WO-DEMO-071']
const OPEN_HOURS = [1.5, 1, 1.2, 0.9, 0.8]

/** AUT-3826: the coming week (19.10.) as the API sends it; `weekend` counts 5,4 h on Monday. */
function buildComingWeek(weekend: boolean) {
  const week = buildWeek('2026-10-19', false, weekend ? '2026-10-18' : '2026-10-15', {})
  if (weekend) {
    week.days[0] = { ...week.days[0], bookedHours: 5.4, ...pool(week.days[0].availableHours, 5.4) }
    week.totals = { bookedHours: 5.4, ...pool(week.totals.availableHours, 5.4) }
  }
  const orders = OPEN_NUMBERS.map((orderNumber, index) => ({
    orderId: `demo-open-${index}`,
    orderNumber,
    status: index === 0 ? ('IN_PROGRESS' as const) : ('INTAKE' as const),
    occupancyKind: 'BOOKING' as const,
    plate: `W ${index + 1}00 OF`,
    vehicleLabel: null,
    customerName: null,
    mechanicName: null,
    taskTitles: [],
    plannedLaborHours: OPEN_HOURS[index],
    plannedHoursSource: 'POSITIONS' as const,
    dayIndex: 1,
    dayCount: 1,
    scheduledStartAt: '2026-10-14T06:00:00.000Z',
    carriedOverFrom: '2026-10-14',
  }))
  return { ...week, openFromThisWeek: { totalHours: 5.4, countedOnDate: weekend ? '2026-10-19' : null, orders } }
}

async function openComingWeek(page: Page, body: unknown, path = '/workshop/capacity?week=2026-10-19') {
  await mockHolidays(page, [])
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
  await new AutoCorePage(page, C.page.title).navigate(path)
}

test.describe('AUT-3826: cars still open from this week', () => {
  for (const width of [1280, 375]) {
    test(`WHEN the coming week is opened at the weekend THEN the open cars have their own line and count on Monday at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const { consoleErrors, failedResponses } = collectFlowErrors(page)
      await openComingWeek(page, buildComingWeek(true), '/workshop/capacity')

      const block = page.getByTestId('capacity-open-orders')
      await expect(block.getByRole('heading')).toHaveText('Noch offen aus dieser Woche: 5 Aufträge · 5,4 h')
      await expect(block).toContainText(/Zählt am Mo\., 19\. Okt\. 2026 mit/)
      await expect(block.getByRole('listitem')).toHaveCount(5)
      await expect(page.getByText('WO-DEMO-063', { exact: true })).toHaveCount(1)
      if (width < 1024) {
        await expect(page.getByTestId('capacity-day-total')).toContainText('5,4 h')
      } else {
        await expect(page.getByTestId('capacity-totals-row').getByRole('cell').nth(0)).toContainText('5,4 h')
      }
      await expectNoPageScroll(page)
      expect(consoleErrors).toEqual([])
      expect(failedResponses).toEqual([])

      await testInfo.attach(`capacity-open-orders-weekend-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN the coming week is opened on a weekday THEN the open hours are listed without a counting day', async ({ page }, testInfo) => {
    await openComingWeek(page, buildComingWeek(false))

    const block = page.getByTestId('capacity-open-orders')
    await expect(block.getByRole('heading')).toHaveText('Noch offen aus dieser Woche: 5 Aufträge · 5,4 h')
    await expect(block).not.toContainText('Zählt am')
    await testInfo.attach('capacity-open-orders-weekday-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN no car is open THEN the coming week has no extra line', async ({ page }, testInfo) => {
    await openComingWeek(page, { ...buildComingWeek(false), openFromThisWeek: null })

    await expect(page.getByTestId('capacity-totals-row')).toBeVisible()
    await expect(page.getByTestId('capacity-open-orders')).toHaveCount(0)
    await testInfo.attach('capacity-open-orders-empty-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the week cannot be loaded THEN the error shows and no open line', async ({ page }, testInfo) => {
    await mockHolidays(page, [])
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    )
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity?week=2026-10-19')

    await expect(page.getByRole('alert').filter({ hasText: C.page.loadError })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('capacity-open-orders')).toHaveCount(0)
    await testInfo.attach('capacity-open-orders-error-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-3824 bay cells count the occupied time', () => {
  // As the API reports them: standing time, free time and labor beyond the appointment.
  const CELLS = [
    { bay: 'Bay 1', labor: 6, bookedHours: 8, freeHours: 1.5, overloadHours: 0, dayIndex: 1, dayCount: 1 },
    { bay: 'Bay 2', labor: 3.33, bookedHours: 9.5, freeHours: 0, overloadHours: 0, dayIndex: 2, dayCount: 3 },
    { bay: 'Bay 3', labor: 3.5, bookedHours: 2, freeHours: 7.5, overloadHours: 1.5, dayIndex: 1, dayCount: 1 },
  ]

  async function openOccupancyWeek(page: Page) {
    const source: DemoOrders = Object.fromEntries(
      CELLS.map((entry, index) => [
        entry.bay,
        {
          '2026-10-12': [
            { id: `occ-${index}`, number: `WO-OCC-${index + 1}`, status: 'SCHEDULED', plate: `W ${index + 1} OCC`, hours: entry.labor, start: '2026-10-12T06:00:00.000Z', dayIndex: entry.dayIndex, dayCount: entry.dayCount },
          ],
        },
      ]),
    )
    await setupShellRoutes(page)
    await setupCapacityRoutes(page, [])
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), async (route) => {
      const week = buildWeek('2026-10-12', false, '2026-10-12', source)
      CELLS.forEach(({ bookedHours, freeHours, overloadHours }, index) => {
        Object.assign(week.bays[index].days[0], { bookedHours, freeHours, overloadHours, isOverbooked: overloadHours > 0 })
      })
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(week) })
    })
    await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')
  }

  const free = (hours: string) => C.cell.free.replace('{{hours}}', hours)

  test('WHEN appointments occupy bays THEN cells and the same-day hint show only really free time', async ({ page }, testInfo) => {
    const errors = collectAllFlowErrors(page)
    await openOccupancyWeek(page)
    const mondayOf = (bay: string) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: bay }) }).getByRole('cell').first()

    await expect(mondayOf('Bay 1')).toContainText(free('1,5 h'))
    await testInfo.attach('capacity-occupied-appointment-de-1280', { body: await mondayOf('Bay 1').screenshot(), contentType: 'image/png' })

    await expect(mondayOf('Bay 2')).toContainText(C.cell.fullyBooked)
    await expect(mondayOf('Bay 2').getByRole('link', { name: /im Planer planen/ })).toHaveCount(0)
    await testInfo.attach('capacity-multiday-middle-day-de-1280', { body: await mondayOf('Bay 2').screenshot(), contentType: 'image/png' })

    await expect(mondayOf('Bay 3')).toContainText(C.cell.overbooked.replace('{{hours}}', '1,5 h'))
    await expect(mondayOf('Bay 3')).toContainText(free('7,5 h'))
    await expect(page.getByTestId('capacity-space-hint')).toHaveText(C.cell.spaceHint.replace('{{bays}}', 'Bay 1 (1,5 h)'))
    await testInfo.attach('capacity-overload-space-hint-de-1280', { body: await mondayOf('Bay 3').screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN a bay is occupied all day on a phone THEN the day view offers no planning there', async ({ page }, testInfo) => {
    // Tall phone viewport: the fixed bottom navigation must not cover a bay in the screenshot.
    await page.setViewportSize({ width: 375, height: 1700 })
    await openOccupancyWeek(page)
    const dayView = page.getByTestId('capacity-day-view')

    await expect(dayView.getByText(C.cell.fullyBooked, { exact: true })).toBeVisible()
    await expect(dayView.getByRole('link', { name: /Bay 2, .* im Planer planen/ })).toHaveCount(0)
    await expect(dayView.getByRole('link', { name: /Bay 1, .* im Planer planen/ })).toBeVisible()
    await testInfo.attach('capacity-occupancy-day-view-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-3827: finished orders stay booked', () => {
  /** The demo week with every order of Monday (past) and of Wednesday's Bay 2 (today) finished. */
  const withFinished = (todayStatus: 'IN_PROGRESS' | 'COMPLETED'): DemoOrders => ({
    ...DEMO_ORDERS,
    'Bay 1': {
      ...DEMO_ORDERS['Bay 1'],
      '2026-10-12': DEMO_ORDERS['Bay 1']['2026-10-12'].map((order) => ({ ...order, status: 'INVOICED' })),
    },
    'Bay 2': {
      ...DEMO_ORDERS['Bay 2'],
      '2026-10-14': DEMO_ORDERS['Bay 2']['2026-10-14'].map((order) => ({ ...order, status: todayStatus })),
    },
  })

  for (const width of [1280, 375]) {
    test(`WHEN a past day has finished orders THEN their planned hours show muted as Fertig (de, ${width})`, async ({ page }, testInfo) => {
      const { consoleErrors, failedResponses } = collectFlowErrors(page)
      await page.setViewportSize({ width, height: 900 })
      await setupCapacityRoutes(page, [], true, [NATIONAL_DAY], '2026-10-14', () => withFinished('IN_PROGRESS'))
      await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

      // The phone shows one day at a time: open Monday.
      if (width < 768) await page.getByTestId('capacity-day-view').getByRole('button').first().click()
      const chip = page.locator('[data-finished="true"]').filter({ hasText: 'WO-DEMO-101' })
      await expect(chip.getByText(C.chip.done, { exact: true })).toBeVisible()
      await expect(chip).toContainText('2,5 h')
      await expect(page.getByText(C.cell.dayOccupied.replace('{{hours}}', '6,5 h'), { exact: true }).first()).toBeVisible()

      await testInfo.attach(`capacity-finished-past-day-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
      expect(consoleErrors).toEqual([])
      expect(failedResponses).toEqual([])
    })

    test(`WHEN an order of today is completed THEN the free hours of the day do not rise (de, ${width})`, async ({ page }, testInfo) => {
      const { consoleErrors, failedResponses } = collectFlowErrors(page)
      let todayStatus: 'IN_PROGRESS' | 'COMPLETED' = 'IN_PROGRESS'
      await page.setViewportSize({ width, height: 900 })
      await setupCapacityRoutes(page, [], true, [NATIONAL_DAY], '2026-10-14', () => withFinished(todayStatus))
      await new AutoCorePage(page, C.page.title).navigate('/workshop/capacity')

      const total =
        width < 768
          ? page.getByTestId('capacity-day-total')
          : page.getByTestId('capacity-totals-row').getByRole('cell').nth(2)
      await expect(total).toContainText('frei')
      const before = await total.innerText()

      todayStatus = 'COMPLETED'
      await page.reload()

      const chip = page.locator('[data-finished="true"]').filter({ hasText: 'WO-DEMO-203' })
      await expect(chip.getByText(C.chip.done, { exact: true })).toBeVisible()
      await expect(total).toHaveText(before, { useInnerText: true })

      await testInfo.attach(`capacity-finished-today-free-unchanged-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
      expect(consoleErrors).toEqual([])
      expect(failedResponses).toEqual([])
    })
  }
})
