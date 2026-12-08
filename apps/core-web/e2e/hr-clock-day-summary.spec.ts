import { test, expect, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import { formatLocalDateInZone } from '../src/lib/format/timezone'

/**
 * AUT-1382: /hr/clock shows work, break and doctor time as h:mm per day, the running time while clocked in and a
 * hint when no break was recorded after 6 h. The totals come from the server (mocked here with the 05.12. example:
 * 07:20-12:00 and 12:30-17:00 = 9:10 h work, 0:30 h break).
 */
const ZONE = 'Europe/Vienna'
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const today = () => formatLocalDateInZone(new Date(), ZONE)

type Summary = { workMinutes: number; pauseMinutes: number; doctorMinutes: number; runningSince: string | null; breakMissing: boolean }
const closedDay: Summary = { workMinutes: 550, pauseMinutes: 30, doctorMinutes: 0, runningSince: null, breakMissing: false }
const emptyDay: Summary = { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false }

/** Centers the element and proves nothing (e.g. the fixed phone bottom nav) covers its middle before a screenshot. */
async function revealCentered(locator: Locator) {
  await locator.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await expect
    .poll(() =>
      locator.evaluate((el) => {
        const box = el.getBoundingClientRect()
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        return top !== null && el.contains(top)
      }),
    )
    .toBe(true)
}

const eventAt = (id: string, type: string, time: string) => ({
  id,
  employeeId: EMPLOYEE_ID,
  type,
  source: 'SELF',
  occurredAt: new Date(`${today()}T${time}:00Z`).toISOString(),
  note: null,
  createdAt: new Date(`${today()}T${time}:00Z`).toISOString(),
  correctsEventId: null,
  voided: false,
  voidReason: null,
  voidedAt: null,
  needsReview: false,
})
/** Events matching `closedDay` (07:20-12:00, 12:30-17:00 Vienna winter time), so list and totals agree. */
const closedDayEvents = [
  eventAt('e1', 'CLOCK_IN', '06:20'),
  eventAt('e2', 'PAUSE', '11:00'),
  eventAt('e3', 'CLOCK_IN', '11:30'),
  eventAt('e4', 'CLOCK_OUT', '16:00'),
]

type MockOptions = { own: Summary; manager: Summary | 'error' | Record<string, Summary>; state?: string; events?: unknown[]; summaryRequests?: string[] }

async function mockHr(page: Page, options: MockOptions) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(json({ employee: { id: EMPLOYEE_ID, name: 'Thomas Brunner', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 }, clockState: 'CLOCKED_OUT', remainingLeaveMinutes: 12875, timezone: ZONE })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ timezone: ZONE, state: options.state ?? 'CLOCKED_OUT', lastEvent: null, todayEvents: options.events ?? [], summary: options.own })),
  )
  await page.route(new RegExp(`/api/hr/attendance/${EMPLOYEE_ID}/clock`), (route) =>
    route.fulfill(json({ timezone: ZONE, state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [], summary: options.own })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/attendance'), (route) => route.fulfill(json(options.events ?? [])))
  await page.route(/\/api\/hr\/attendance\/summary/, (route) => {
    const url = new URL(route.request().url())
    options.summaryRequests?.push(`day=${url.searchParams.get('day')}&employeeId=${url.searchParams.get('employeeId')}`)
    const { manager } = options
    if (manager === 'error') return route.fulfill(json({ message: 'boom' }, 500))
    if ('workMinutes' in manager) return route.fulfill(json(manager))
    return route.fulfill(json(manager[url.searchParams.get('day') ?? ''] ?? emptyDay))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: EMPLOYEE_ID, name: 'Thomas Brunner', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  const w = viewport.width
  test.describe(`Zeiterfassung day summary at ${w}px (AUT-1382)`, () => {
    test.use({ viewport })

    test('WHEN a day has 07:20-12:00 and 12:30-17:00 THEN work 9:10 h and break 0:30 h show for the day', async ({ page }, testInfo) => {
      const problems: string[] = []
      page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`) })
      page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()}: ${r.url()}`) })
      await mockHr(page, { own: closedDay, manager: closedDay, events: closedDayEvents })
      await new AutoCorePage(page, '').navigate('/hr/clock')

      const summaries = page.getByTestId('attendance-day-summary')
      await expect(summaries).toHaveCount(1)
      for (const summary of await summaries.all()) {
        await expect(summary.getByTestId('summary-work')).toContainText('9:10 h')
        await expect(summary.getByTestId('summary-pause')).toContainText('0:30 h')
        await expect(summary.getByTestId('summary-doctor')).toContainText('0:00 h')
      }
      await expectNoPageScroll(page)
      expect(problems, 'console and network errors').toEqual([])
      await revealCentered(summaries.first())
      await testInfo.attach(`hr-clock-day-summary-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the employee is clocked in THEN the running time since Kommen and the missing-break hint show', async ({ page }, testInfo) => {
      const since = new Date(Date.now() - 400 * 60_000).toISOString()
      const running: Summary = { workMinutes: 400, pauseMinutes: 0, doctorMinutes: 0, runningSince: since, breakMissing: true }
      await mockHr(page, { own: running, manager: running, state: 'CLOCKED_IN' })
      await new AutoCorePage(page, '').navigate('/hr/clock')

      await expect(page.getByTestId('summary-running').first()).toContainText('Läuft seit')
      await expect(page.getByTestId('summary-running').first()).toContainText('6:40 h')
      await expect(page.getByTestId('summary-break-missing').first()).toContainText('Keine Pause nach 6 h erfasst.')
      await revealCentered(page.getByTestId('attendance-day-summary').first())
      await expectNoPageScroll(page)
      await testInfo.attach(`hr-clock-day-summary-running-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a day has no events THEN all totals are 0:00 h and no hint shows', async ({ page }, testInfo) => {
      await mockHr(page, { own: emptyDay, manager: emptyDay })
      await new AutoCorePage(page, '').navigate('/hr/clock')

      await expect(page.getByTestId('summary-work').first()).toContainText('0:00 h')
      await expect(page.getByTestId('summary-running')).toHaveCount(0)
      await expect(page.getByTestId('summary-break-missing')).toHaveCount(0)
      await revealCentered(page.getByTestId('attendance-day-summary').first())
      await testInfo.attach(`hr-clock-day-summary-empty-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the day totals request fails THEN a short fallback text shows and the page stays usable', async ({ page }, testInfo) => {
      await mockHr(page, { own: closedDay, manager: 'error' })
      await new AutoCorePage(page, '').navigate('/hr/clock')

      await expect(page.getByTestId('summary-unavailable')).toContainText('Tagessummen nicht verfügbar.')
      await expect(page.getByRole('button', { name: 'Kommen' })).toBeVisible()
      await expect(page.getByLabel('Anwesenheitstag')).toHaveValue(today())
      await revealCentered(page.getByTestId('summary-unavailable'))
      await testInfo.attach(`hr-clock-day-summary-error-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
    test('WHEN the manager selects 05.12. THEN the request carries day and employee and 9:10 h / 0:30 h show', async ({ page }, testInfo) => {
      const requests: string[] = []
      await mockHr(page, { own: emptyDay, manager: { '2026-12-05': closedDay }, summaryRequests: requests })
      await new AutoCorePage(page, '').navigate('/hr/clock')
      await expect(page.getByTestId('summary-work').last()).toContainText('0:00 h')

      await page.getByLabel('Anwesenheitstag').fill('2026-12-05')

      await expect.poll(() => requests).toContain(`day=2026-12-05&employeeId=${EMPLOYEE_ID}`)
      const manager = page.getByTestId('attendance-day-summary').last()
      await expect(manager.getByTestId('summary-work')).toContainText('9:10 h')
      await expect(manager.getByTestId('summary-pause')).toContainText('0:30 h')
      await revealCentered(manager)
      await testInfo.attach(`hr-clock-day-summary-past-day-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
