import { test, expect, type Page, type Route, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockPlannedOrders, mockLeaveApprovalDefaults } from './fixtures/hr-leave'

/**
 * AUT-1436: WHEN a single day is booked as "Vormittag" THEN the preview shows a half day (rest drops by 0,5 days),
 * the booking is sent with dayPart MORNING, and a range offers no day part; the flow logs no console or network errors.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'
const HALF_DAY_REST = { before: 12750, after: 12495 } // 25 -> 24,5 days at 510 min per day

type PreviewMock = { requests: string[]; respond: (route: Route) => Promise<void> }

const halfDayPreview = (route: Route) =>
  route.fulfill(
    json({
      workdays: 1,
      minutesCharged: 255,
      bookable: true,
      parts: [{ year: 2026, workdays: 1, minutesCharged: 255, remainingBeforeMinutes: HALF_DAY_REST.before, remainingAfterMinutes: HALF_DAY_REST.after, bookable: true }],
    }),
  )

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
function respondBooked(route: Route, posted: unknown[]) {
  const body = route.request().postDataJSON() as Record<string, unknown>
  posted.push(body)
  return route.fulfill(
    json({ id: 'leave-half', employeeId: EMPLOYEE_ID, status: 'BOOKED', leaveType: 'VACATION', minutesCharged: 255, note: null, cancelReason: null, rejectReason: null, createdByUserId: null, createdAt: '2026-12-15T00:00:00.000Z', updatedAt: '2026-12-15T00:00:00.000Z', ...body }),
  )
}

async function mockLeave(page: Page, preview: PreviewMock, posted: unknown[]) {
  await mockPlannedOrders(page)
  const holidays = [{ id: 'h-1', name: 'Neujahr', observedOn: '2026-01-01', repeatsAnnually: true, isClosed: true, openTime: null, closeTime: null, source: 'IMPORTED' }]
  const site = { id: 'site-1', code: 'WIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' }
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([site])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(
      json({
        employee: { id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: 12875,
        averageWorkdayMinutes: 510,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) => {
    if (route.request().method() !== 'POST') {
      return route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [] }))
    }
    return respondBooked(route, posted)
  })
  await mockLeaveApprovalDefaults(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => {
    if (route.request().method() !== 'POST') return route.fulfill(json([]))
    return respondBooked(route, posted)
  })
  await page.route(/\/api\/hr\/leave\/preview/, (route) => {
    preview.requests.push(new URL(route.request().url()).searchParams.toString())
    return preview.respond(route)
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', isActive: true, averageWorkdayMinutes: 510 }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(schedule)))
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: holidays })))
}

async function openSheet(page: Page, startOn: string, endOn: string) {
  await page.setViewportSize({ width: 375, height: 812 })
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByRole('button', { name: '+ Urlaub' }).first().click()
  await page.getByRole('dialog').getByRole('textbox', { name: 'Beginn', exact: true }).fill(startOn)
  await page.getByRole('dialog').getByRole('textbox', { name: 'Ende', exact: true }).fill(endOn)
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

const DAY = '2026-12-24'
const NOW = '2026-12-14T10:00:00.000Z'

const rangePreview = (route: Route) =>
  route.fulfill(
    json({
      workdays: 2,
      minutesCharged: 1020,
      bookable: true,
      parts: [{ year: 2026, workdays: 2, minutesCharged: 1020, remainingBeforeMinutes: 12750, remainingAfterMinutes: 11730, bookable: true }],
    }),
  )

test.describe('Halber Urlaubstag (AUT-1436)', () => {
  test('WHEN a single day is booked as Vormittag THEN the preview shows a half day and the booking carries dayPart', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(NOW)
    const errors = collectErrors(page)
    const posted: unknown[] = []
    const preview: PreviewMock = { requests: [], respond: halfDayPreview }
    await mockLeave(page, preview, posted)
    await openSheet(page, DAY, DAY)

    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Tagesanteil').selectOption('MORNING')
    await expect(dialog.getByTestId('leave-preview')).toHaveText('Halber Tag · 4 h 15 min · Rest 2026: 25 → 24,5 Tage')
    expect(new URLSearchParams(preview.requests.at(-1)).get('dayPart')).toBe('MORNING')
    await attach(page, testInfo, 'leave-half-day-preview-de-375')

    await dialog.getByRole('button', { name: 'Buchen', exact: true }).click()
    await expect.poll(() => posted.length).toBe(1)
    expect(posted[0]).toMatchObject({ startOn: DAY, endOn: DAY, dayPart: 'MORNING' })
    expect(errors, 'console and network errors').toEqual([])
  })

  test('WHEN the range spans several days THEN no day part is offered', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(NOW)
    const errors = collectErrors(page)
    const preview: PreviewMock = { requests: [], respond: rangePreview }
    await mockLeave(page, preview, [])
    await openSheet(page, DAY, '2026-12-25')

    await expect(page.getByRole('dialog').getByLabel('Beginn', { exact: true })).toBeVisible()
    await expect(page.getByRole('dialog').getByLabel('Tagesanteil')).toHaveCount(0)
    await expect(page.getByRole('dialog').getByTestId('leave-preview')).toHaveText('2 Arbeitstage · 17 h 00 min · Rest 2026: 25 → 23 Tage')
    await attach(page, testInfo, 'leave-range-no-day-part-de-375')
    expect(errors, 'console and network errors').toEqual([])
  })
})
