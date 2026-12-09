import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEmptyPlanner } from './fixtures/hr-leave'

/** AUT-1420: the leave booking sheet warns when no holidays exist for the booking year (holidays count as leave). */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'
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
const christtag = {
  id: 'h-1',
  name: 'Christtag',
  observedOn: '2026-12-25',
  repeatsAnnually: false,
  isClosed: true,
  openTime: null,
  closeTime: null,
  source: 'IMPORTED',
}

async function mockLeave(page: Page, holidays: unknown[]) {
  const site = { id: 'site-1', code: 'WIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' }
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([site])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(
      json({
        employee: { id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: 12875,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
    route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  // AUT-1421: the sheet previews the range; a bookable preview keeps this flow unchanged.
  await page.route(/\/api\/hr\/leave\/preview/, (route) =>
    route.fulfill(json({ year: 2026, workdays: 8, minutesCharged: 4320, remainingBeforeMinutes: 12875, remainingAfterMinutes: 8555, bookable: true })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(schedule)))
  await mockEmptyPlanner(page)
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: holidays })))
}

async function openSheet(page: Page, width: number) {
  await page.setViewportSize({ width, height: 812 })
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByRole('button', { name: '+ Urlaub' }).first().click()
  await page.getByRole('dialog').getByLabel('Beginn').fill('2026-12-21')
  await page.getByRole('dialog').getByLabel('Ende').fill('2026-12-31')
}

/** Collects console errors, page errors and failed (>= 400) responses of the flow. */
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

test.describe('Urlaub buchen: missing holidays (AUT-1420)', () => {
  for (const width of [375, 1280]) {
    test(`shows the hint with the setup link when 2026 has no holidays at ${width}px`, async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      await mockLeave(page, [])
      await openSheet(page, width)

      const hint = page.getByTestId('leave-holidays-missing')
      await expect(hint).toContainText('Für 2026 sind keine Feiertage hinterlegt')
      const link = hint.getByRole('link', { name: 'Feiertage einrichten' })
      await expect(link).toHaveAttribute('href', '/settings/hours')
      expect((await link.boundingBox())!.height, 'link height').toBeGreaterThanOrEqual(44)
      await attach(page, testInfo, `leave-holidays-missing-de-${width}`)
      expect(errors, 'console and network errors').toEqual([])
    })
  }

  test('shows no hint when holidays exist for the booking year', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await mockLeave(page, [christtag])
    await openSheet(page, 375)

    await expect(page.getByRole('dialog').getByLabel('Ende')).toHaveValue('2026-12-31')
    await expect(page.getByTestId('leave-holidays-missing')).toHaveCount(0)
    await attach(page, testInfo, 'leave-holidays-present-de-375')
    expect(errors, 'console and network errors').toEqual([])
  })
})
