import { test, expect, type Page } from '@playwright/test'
import type { PlannerBooking } from '../src/api/workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { createMockBay } from './utils/mock-factories'

const P = DE_WORKSHOP.planner
const BAY = createMockBay({ id: 'bay-multi-001', name: 'Multi Bay 01', isActive: true, sortOrder: 1 })
const OTHER_BAY = createMockBay({ id: 'bay-multi-002', name: 'Multi Bay 02', isActive: true, sortOrder: 2 })
const OPENINGS = [1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday,
  isClosed: false,
  openTime: '07:30',
  closeTime: weekday === 6 ? '12:00' : '17:00',
}))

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

const FLORIAN = { id: 'emp-florian', name: 'Florian Brandl' }

function multiDay(endIso: string): PlannerBooking {
  return {
    orderId: '0055',
    orderNumber: 'WO-2026-0055',
    bayId: BAY.id,
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    // Thu 10.12. 11:00 Vienna to Sat 12.12.
    scheduledStartAt: '2026-12-10T10:00:00.000Z',
    scheduledEndAt: endIso,
    mechanicId: FLORIAN.id,
    mechanicName: FLORIAN.name,
    customer: { id: 'cust-1', displayName: 'Susi Sorglos' },
    vehicle: { id: 'veh-1', make: 'Audi', model: 'A4', year: 2020, plate: 'IL-4WD1' },
  } as PlannerBooking
}

async function openWeek(page: Page, bookings: PlannerBooking[], employeesAway: object[]) {
  await page.clock.setFixedTime(new Date('2026-12-07T04:00:00.000Z'))
  const planner = {
    timezone: 'Europe/Vienna',
    slotMinutes: 60,
    range: { from: '2026-12-06T23:00:00.000Z', to: '2026-12-13T23:00:00.000Z' },
    bays: [BAY, OTHER_BAY],
    openings: OPENINGS,
    holidays: [],
    employeesAway,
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
    window.localStorage.setItem('workshop-planner-view', 'week')
    window.localStorage.setItem('acp:sidebar-collapsed', 'true')
  })
  await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-12-10')
}

const AWAY = [{ employeeId: FLORIAN.id, name: FLORIAN.name, startOn: '2026-12-10', endOn: '2026-12-11', leaveId: 'leave-1' }]
const DAYS = ['2026-12-10', '2026-12-11', '2026-12-12']

function cardOn(page: Page, date: string) {
  return page.getByTestId(`planner-week-slot-${BAY.id}__${date}`).getByTestId('planner-booking-0055')
}

test.describe('AUT-2411: multi-day appointments in the week planner', () => {
  for (const width of [1280, 375]) {
    test(`WHEN a Thu-Sat appointment lies inside the opening hours THEN no day shows "outside hours" and away only marks Thu-Fri (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = collectErrors(page)
      await openWeek(page, [multiDay('2026-12-12T10:00:00.000Z')], AWAY)

      for (const date of DAYS) {
        await expect(cardOn(page, date)).toBeVisible()
        await expect(cardOn(page, date).getByTestId('planner-booking-conflict')).toHaveCount(0)
      }
      await expect(cardOn(page, '2026-12-10').getByTestId('planner-booking-day-part')).toHaveText('Tag 1/3')
      await expect(cardOn(page, '2026-12-12').getByTestId('planner-booking-day-part')).toHaveText('Tag 3/3')
      await expect(cardOn(page, '2026-12-10')).toContainText('Abwesend')
      await expect(cardOn(page, '2026-12-11')).toContainText('Abwesend')
      await expect(cardOn(page, '2026-12-12')).not.toContainText('Abwesend')
      expect(errors).toEqual([])
      await testInfo.attach(`aut-2411-multiday-week-inside-hours-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN the last day ends after closing THEN only that day is still flagged', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = collectErrors(page)
    await openWeek(page, [multiDay('2026-12-12T12:00:00.000Z')], [])

    await expect(cardOn(page, '2026-12-12').getByTestId('planner-booking-conflict')).toBeVisible()
    await expect(cardOn(page, '2026-12-10').getByTestId('planner-booking-conflict')).toHaveCount(0)
    await expect(cardOn(page, '2026-12-11').getByTestId('planner-booking-conflict')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('aut-2411-multiday-week-last-day-outside-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN no mechanic is away THEN no day shows the away marker', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await openWeek(page, [multiDay('2026-12-12T10:00:00.000Z')], [])
    await expect(cardOn(page, '2026-12-11')).toBeVisible()
    await expect(page.getByText('Abwesend')).toHaveCount(0)
    await testInfo.attach('aut-2411-multiday-week-no-away-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
