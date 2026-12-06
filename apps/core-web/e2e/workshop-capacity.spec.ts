import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'

const C = DE_WORKSHOP.capacity

type DemoOrder = {
  id: string
  number: string
  status: 'SCHEDULED' | 'INTAKE' | 'IN_PROGRESS'
  plate: string
  hours: number
  start: string
  carriedOverFrom?: string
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
      { id: 'demo-101', number: 'WO-DEMO-101', status: 'SCHEDULED', plate: 'W 123 AB', hours: 2.5, start: '2026-10-12T06:00:00.000Z' },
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
      { id: 'demo-203', number: 'WO-DEMO-203', status: 'SCHEDULED', plate: 'L 333 LM', hours: 2, start: '2026-10-14T05:30:00.000Z' },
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

function buildCell(bayName: string, day: (typeof WEEK_DAYS)[number]) {
  const orders = DEMO_ORDERS[bayName]?.[day.date] ?? []
  const booked = orders.reduce((sum, order) => sum + order.hours, 0)
  return {
    date: day.date,
    capacityHours: day.capacityHours,
    bookedHours: booked,
    freeHours: Math.max(0, day.capacityHours - booked),
    isOverbooked: booked > day.capacityHours,
    orders: orders.map((order) => ({
      orderId: order.id,
      orderNumber: order.number,
      status: order.status,
      occupancyKind: 'BOOKING',
      plate: order.plate,
      plannedLaborHours: order.hours,
      scheduledStartAt: order.start,
      carriedOverFrom: order.carriedOverFrom ?? null,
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

function buildWeek(weekStart: string, withUnassigned = true) {
  const days = WEEK_DAYS.map((day, index) => ({
    ...day,
    date: addDays(weekStart, index),
    isClosed: day.capacityHours === 0,
    holidayName: null,
  }))
  return {
    timezone: 'Europe/Vienna',
    today: '2026-10-14',
    weekStart,
    days: days.map(({ date, isClosed, openTime, closeTime, capacityHours, holidayName }, dayIndex) => ({
      date,
      isClosed,
      openTime,
      closeTime,
      capacityHours,
      bookedHours:
        Object.values(DEMO_ORDERS).reduce(
          (sum, byDay) =>
            sum + (byDay[WEEK_DAYS[dayIndex].date] ?? []).reduce((daySum, order) => daySum + order.hours, 0),
          0,
        ) + (withUnassigned && dayIndex === 2 ? UNASSIGNED_ORDER.hours : 0),
      holidayName,
    })),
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
          plannedLaborHours: order.hours,
          scheduledStartAt: order.start,
          carriedOverFrom: null,
        })),
      }
    }),
    bays: ['Bay 1', 'Bay 2', 'Bay 3'].map((name, index) => ({
      id: `bay-demo-${index + 1}`,
      name,
      sortOrder: index + 1,
      days: WEEK_DAYS.map((day, dayIndex) => buildCell(name, { ...day, date: days[dayIndex].date })),
    })),
  }
}

function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

async function setupCapacityRoutes(page: Page, requestedUrls: string[], withUnassigned = true) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), async (route) => {
    const url = new URL(route.request().url())
    requestedUrls.push(url.search)
    const weekStart = url.searchParams.get('weekStart') ?? '2026-10-12'
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildWeek(weekStart, withUnassigned)),
    })
  })
}

test.describe('Workshop capacity week board', () => {
  test('shows bays as rows with free hours and highlights overbooked cells', async ({ page }, testInfo) => {
    const requested: string[] = []
    await setupCapacityRoutes(page, requested)
    const corePage = new AutoCorePage(page, C.page.title)
    await corePage.navigate('/workshop/capacity')

    await expect(page.getByRole('heading', { name: C.page.title, exact: true })).toBeVisible()
    await expect(page.getByRole('rowheader')).toHaveText([C.weekGrid.unassigned, 'Bay 1', 'Bay 2', 'Bay 3'])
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

  test('shows orders without a bay in their own row at the top', async ({ page }, testInfo) => {
    await setupCapacityRoutes(page, [])
    const corePage = new AutoCorePage(page, C.page.title)
    await corePage.navigate('/workshop/capacity')

    const row = page.getByTestId('capacity-unassigned-row')
    await expect(row.getByRole('rowheader')).toHaveText(C.weekGrid.unassigned)
    await expect(row.getByRole('link', { name: /WO-DEMO-901/ })).toHaveAttribute(
      'href',
      '/workshop/orders/demo-901',
    )
    await expect(page.getByText(C.weekGrid.dayBooked.replace('{{hours}}', '2,4 h'), { exact: true })).toBeVisible()

    await testInfo.attach('capacity-unassigned-row-de-desktop', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('shows no unassigned row when every order has a bay', async ({ page }, testInfo) => {
    await setupCapacityRoutes(page, [], false)
    const corePage = new AutoCorePage(page, C.page.title)
    await corePage.navigate('/workshop/capacity')

    await expect(page.getByRole('rowheader')).toHaveText(['Bay 1', 'Bay 2', 'Bay 3'])
    await expect(page.getByTestId('capacity-unassigned-row')).toHaveCount(0)

    await testInfo.attach('capacity-no-unassigned-row-de-desktop', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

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

  test('shows carried-over orders on today with an overdue or occupied marker', async ({ page }, testInfo) => {
    const requested: string[] = []
    await setupCapacityRoutes(page, requested)
    const corePage = new AutoCorePage(page, C.page.title)
    await corePage.navigate('/workshop/capacity')

    const markers = page.getByTestId('capacity-chip-carried-over')
    await expect(markers).toHaveCount(2)
    await expect(page.getByText('Überfällig seit 13.10.2026', { exact: true })).toBeVisible()
    await expect(page.getByText('Belegt seit 09.10.2026', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: /WO-DEMO-205/ })).toBeVisible()

    await testInfo.attach('workshop-capacity-carried-over-de-desktop', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('shows carried-over orders at 375px width', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setupCapacityRoutes(page, [])
    const corePage = new AutoCorePage(page, C.page.title)
    await corePage.navigate('/workshop/capacity')

    const overdue = page.getByText('Überfällig seit 13.10.2026', { exact: true })
    await expect(overdue).toBeVisible()
    // Centre today's Bay 3 chip so it is clear of the bottom nav in the viewport shot.
    await overdue.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }))
    await expect(overdue).toBeInViewport({ ratio: 1 })

    await testInfo.attach('workshop-capacity-carried-over-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('moves to the next week and sends weekStart to the API', async ({ page }) => {
    const requested: string[] = []
    await setupCapacityRoutes(page, requested)
    const corePage = new AutoCorePage(page, C.page.title)
    await corePage.navigate('/workshop/capacity')

    await page.getByRole('button', { name: C.page.nextWeek }).click()

    await expect.poll(() => requested.some((search) => search.includes('weekStart=2026-10-19'))).toBe(true)
  })
})
