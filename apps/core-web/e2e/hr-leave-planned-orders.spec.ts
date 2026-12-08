import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1423: the leave booking sheet warns about open planned orders of the mechanic (warning only, booking stays possible). */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const ME_ID = '11111111-1111-4111-8111-111111111111'
const LUKAS_ID = '22222222-2222-4222-8222-222222222222'
const lukasBooking = {
  orderId: 'order-1',
  orderNumber: 'WO-2026-0001',
  status: 'SCHEDULED',
  occupancyKind: 'BOOKING',
  bayId: 'bay-1',
  mechanicId: LUKAS_ID,
  mechanicName: 'Lukas Hofer',
  scheduledStartAt: '2026-12-07T06:00:00.000Z',
  scheduledEndAt: '2026-12-07T08:00:00.000Z',
  customer: null,
  vehicle: { id: 'v-1', licensePlate: 'W-1234X', make: 'VW', model: 'Golf' },
}

const workday = (weekday: number, isWorking: boolean) => ({
  weekday,
  isWorking,
  startTime: isWorking ? '08:00' : null,
  endTime: isWorking ? '17:30' : null,
  breakMinutes: isWorking ? 60 : 0,
})
const schedule = {
  current: {
    id: 'sched-1',
    effectiveFrom: '2026-01-01',
    siteId: null,
    days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => workday(weekday, weekday <= 5)),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  history: [],
}

async function mockLeave(page: Page, bookings: unknown[]) {
  const site = { id: 'site-1', code: 'WIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' }
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([site])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(
      json({
        employee: { id: ME_ID, name: 'Max Mechaniker', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: 12875,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
    route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) =>
    route.request().method() === 'POST' ? route.fulfill(json({ id: 'leave-1' })) : route.fulfill(json([])),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(
      json({
        data: [
          { id: ME_ID, name: 'Max Mechaniker', role: 'MECHANIC', isActive: true },
          { id: LUKAS_ID, name: 'Lukas Hofer', role: 'MECHANIC', isActive: true },
        ],
        meta: { total: 2, page: 1, limit: 100, pageCount: 1 },
      }),
    ),
  )
  await page.route(new RegExp(`/api/hr/employees/(${ME_ID}|${LUKAS_ID})/work-schedule`), (route) => route.fulfill(json(schedule)))
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) =>
    route.fulfill(json({ data: [{ id: 'h-1', name: 'Christtag', observedOn: '2026-12-25', repeatsAnnually: false, isClosed: true, openTime: null, closeTime: null, source: 'IMPORTED' }] })),
  )
  await page.route(/\/api\/workshop\/planner\?/, (route) =>
    route.fulfill(json({ timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], employeesAway: [], bookings })),
  )
}

async function openSheetForLukas(page: Page, width: number) {
  await page.setViewportSize({ width, height: 812 })
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByRole('button', { name: '+ Urlaub' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Mitarbeiter').selectOption(LUKAS_ID)
  await dialog.getByLabel('Beginn').fill('2026-12-07')
  await dialog.getByLabel('Ende').fill('2026-12-07')
}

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

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Urlaub buchen: geplante Aufträge (AUT-1423)', () => {
  for (const width of [375, 1280]) {
    test(`warns with order number and planner link, booking stays possible at ${width}px`, async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      await mockLeave(page, [lukasBooking])
      await openSheetForLukas(page, width)

      const hint = page.getByTestId('leave-planned-orders')
      await expect(hint).toContainText('Lukas Hofer: 1 geplanter Auftrag im Zeitraum')
      await expect(hint).toContainText('WO-2026-0001, 07.12.2026 07:00')
      const link = hint.getByRole('link', { name: 'Im Planer umplanen' })
      await expect(link).toHaveAttribute('href', '/workshop/planner?date=2026-12-07')
      expect((await link.boundingBox())!.height, 'link height').toBeGreaterThanOrEqual(44)
      await attach(page, testInfo, `leave-planned-orders-warning-de-${width}`)

      const booked = page.waitForRequest((request) => request.url().includes('/api/hr/leave') && request.method() === 'POST')
      await page.getByRole('dialog').getByRole('button', { name: '+ Urlaub' }).click()
      await booked
      await expect(page.getByText(/Gebucht\. 1 geplanter Auftrag betroffen \(WO-2026-0001\)/)).toBeVisible()
      const toast = page.locator('[data-sonner-toast][data-mounted="true"]')
      await expect(toast.getByRole('button', { name: 'Im Planer umplanen' })).toBeVisible()
      await expect(toast).toHaveCSS('opacity', '1')
      await attach(page, testInfo, `leave-planned-orders-toast-de-${width}`)
      expect(errors, 'console and network errors').toEqual([])
    })
  }

  test('shows no warning without planned orders', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await mockLeave(page, [])
    await openSheetForLukas(page, 375)

    await expect(page.getByRole('dialog').getByLabel('Ende')).toHaveValue('2026-12-07')
    await expect(page.getByTestId('leave-planned-orders')).toHaveCount(0)
    await attach(page, testInfo, 'leave-planned-orders-empty-de-375')
    expect(errors, 'console and network errors').toEqual([])
  })
})
