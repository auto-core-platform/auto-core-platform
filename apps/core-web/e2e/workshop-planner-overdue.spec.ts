import { test, expect, type Page } from '@playwright/test'
import type { PlannerBooking } from '../src/api/workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { createMockBay } from './utils/mock-factories'

const P = DE_WORKSHOP.planner
const BAY = createMockBay({ id: 'bay-overdue-001', name: 'Overdue Bay 01', isActive: true, sortOrder: 1 })
const OTHER_BAY = createMockBay({ id: 'bay-overdue-002', name: 'Overdue Bay 02', isActive: true, sortOrder: 2 })
const MONDAY = '2026-08-17'
const OPENINGS = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  isClosed: false,
  openTime: '07:30',
  closeTime: '17:00',
}))

const OVERDUE: PlannerBooking = {
  orderId: '0053',
  orderNumber: 'WO-2026-0053',
  bayId: BAY.id,
  status: 'IN_PROGRESS',
  occupancyKind: 'OVERDUE_ON_FLOOR',
  // As the backend sends it: the card starts at today's opening, the stored window is in plannedStartAt / overdueSince.
  scheduledStartAt: `${MONDAY}T06:00:00.000Z`,
  scheduledEndAt: `${MONDAY}T15:00:00.000Z`,
  overdueSince: '2026-08-14T09:00:00.000Z',
  plannedStartAt: '2026-08-14T07:00:00.000Z',
  customer: { id: 'cust-1', displayName: 'Susi Sorglos' },
  vehicle: { id: 'veh-1', make: 'Audi', model: 'A4', year: 2020, plate: 'W-0053A' },
} as PlannerBooking

function collectErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(message.text())
    }
  })
  page.on('response', (response) => {
    const { pathname } = new URL(response.url())
    if (response.status() >= 400 && pathname.startsWith('/api/workshop')) {
      errors.push(`${response.status()} ${response.url()}`)
    }
  })
  return errors
}

async function openPlanner(page: Page, bookings: PlannerBooking[]) {
  await page.clock.setFixedTime(new Date('2026-08-17T04:00:00.000Z'))
  const planner = {
    timezone: 'Europe/Vienna',
    slotMinutes: 60,
    range: { from: `${MONDAY}T05:30:00.000Z`, to: '2026-08-18T05:30:00.000Z' },
    bays: [BAY, OTHER_BAY],
    openings: OPENINGS,
    holidays: [],
    employeesAway: [],
    onlineRequests: [],
    bookings,
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill({
      json: { timezone: planner.timezone, slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: OPENINGS },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) => route.fulfill({ json: planner }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ json: { mechanics: [], bays: planner.bays } }),
  )
  await page.addInitScript(() => {
    window.localStorage.setItem('workshop-planner-view', 'day')
    window.localStorage.setItem('acp:sidebar-collapsed', 'true')
  })
  await new AutoCorePage(page, P.page.title).navigate(`/workshop/planner?date=${MONDAY}`)
}

test.describe('AUT-2409: overdue running order holds its bay in the planner', () => {
  for (const width of [1280, 375]) {
    test(`WHEN a running order is past its planned end THEN today's planner shows it on its bay flagged overdue (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const errors = collectErrors(page)
      await openPlanner(page, [OVERDUE])

      const card = page.getByTestId('planner-booking-0053')
      await expect(card).toBeVisible()
      await expect(card.getByTestId('planner-booking-overdue')).toContainText('14.08.2026')
      expect(errors).toEqual([])
      await testInfo.attach(`aut-2409-planner-overdue-on-bay-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN no order is overdue THEN no overdue flag is shown', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const errors = collectErrors(page)
    await openPlanner(page, [{ ...OVERDUE, orderId: '0054', occupancyKind: 'BOOKING', overdueSince: undefined, scheduledStartAt: `${MONDAY}T06:00:00.000Z` } as PlannerBooking])

    await expect(page.getByTestId('planner-booking-0054')).toBeVisible()
    await expect(page.getByTestId('planner-booking-overdue')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('aut-2409-planner-no-overdue-flag-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
