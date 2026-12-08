import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import { formatLocalDateInZone, zonedWallClockToUtc } from '../src/lib/format/timezone'

/**
 * AUT-1378: the workshop manager sees all active employees with status, in and out for the day on one screen,
 * can filter present/absent, sees booked leave and selects an employee with one click. Dates come from the real
 * clock in the tenant time zone, never from literals.
 */
const ZONE = 'Europe/Vienna'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const today = formatLocalDateInZone(new Date(), ZONE)
const [Y, M, D] = today.split('-').map(Number)
const at = (time: string) => {
  const [hour, minute] = time.split(':').map(Number)
  return zonedWallClockToUtc(ZONE, Y, M, D, hour, minute).toISOString()
}

const TEAM = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Anna Leiter' },
  { id: '22222222-2222-4222-8222-222222222222', name: 'Bernd Mechaniker' },
  { id: '33333333-3333-4333-8333-333333333333', name: 'Clara Urlaub' },
]
const [ANNA, BERND, CLARA] = TEAM

const event = (id: string, employeeId: string, type: string, time: string) => ({
  id, employeeId, type, source: 'SELF', occurredAt: at(time), note: null, createdAt: at(time),
  correctsEventId: null, voided: false, voidReason: null, voidedAt: null, needsReview: false,
})

type Mock = { events?: ReturnType<typeof event>[]; leave?: unknown[]; failAttendance?: boolean }

async function mockHr(page: Page, { events = [], leave = [], failAttendance = false }: Mock = {}) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(json({ employee: { ...ANNA, role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 }, clockState: 'CLOCKED_OUT', remainingLeaveMinutes: 12875, timezone: ZONE })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ timezone: ZONE, state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [] })),
  )
  await page.route(/\/api\/hr\/attendance\/[0-9a-f-]+\/clock/, (route) => {
    const own = route.request().url().includes(BERND.id)
    return route.fulfill(json({ timezone: ZONE, state: own ? 'CLOCKED_IN' : 'CLOCKED_OUT', lastEvent: null, todayEvents: [] }))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: TEAM.map((member) => ({ ...member, role: 'MECHANIC', isActive: true })), meta: { total: 3, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(/\/api\/hr\/leave(\?.*)?$/, (route) => route.fulfill(json(leave)))
  await page.route(/\/api\/hr\/attendance\/summary/, (route) => route.fulfill(json({ workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false })))
  await page.route(/\/api\/hr\/attendance(\?.*)?$/, (route) =>
    failAttendance
      ? route.fulfill(json({ statusCode: 500, message: 'x' }, 500))
      : route.fulfill(json(events)),
  )
}

async function open(page: Page) {
  await new AutoCorePage(page, '').navigate('/hr/clock')
  await expect(page.getByTestId('team-attendance-overview')).toBeVisible()
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
  const w = viewport.width
  test.describe(`Team-Anwesenheit at ${w}px (AUT-1378)`, () => {
    test.use({ viewport })

    test('WHEN the manager opens the page THEN all employees show status, Kommen and Gehen and a click selects one', async ({ page }, testInfo) => {
      await mockHr(page, {
        events: [
          event('a1', ANNA.id, 'CLOCK_IN', '00:01'),
          event('a2', ANNA.id, 'CLOCK_OUT', '00:02'),
          event('b1', BERND.id, 'CLOCK_IN', '00:01'),
        ],
        leave: [{ id: 'l1', employeeId: CLARA.id, status: 'BOOKED', startOn: today, endOn: today }],
      })
      await open(page)
      const overview = page.getByTestId('team-attendance-overview')

      await expect(overview.getByTestId(`team-attendance-row-${ANNA.id}`)).toContainText('Gegangen')
      await expect(overview.getByTestId(`team-attendance-row-${BERND.id}`)).toContainText('Eingestempelt')
      await expect(overview.getByTestId(`team-attendance-row-${CLARA.id}`)).toContainText('Urlaub')
      if (w === 375) await expectNoPageScroll(page)
      await overview.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `team-attendance-overview-de-${w}`)

      await overview.getByTestId(`team-attendance-row-${BERND.id}`).click()
      await expect(page.getByLabel('Mitarbeiter', { exact: true })).toHaveValue(BERND.id)
      await expect(overview.getByTestId(`team-attendance-row-${BERND.id}`)).toHaveAttribute('aria-pressed', 'true')
      await attach(page, testInfo, `team-attendance-row-selected-de-${w}`)
    })

    test('WHEN filtering to present THEN only clocked-in employees remain', async ({ page }, testInfo) => {
      await mockHr(page, { events: [event('b1', BERND.id, 'CLOCK_IN', '00:01')] })
      await open(page)
      const overview = page.getByTestId('team-attendance-overview')

      await overview.getByRole('button', { name: 'Anwesend' }).click()
      await expect(overview.getByRole('button', { name: 'Anwesend' })).toHaveAttribute('aria-pressed', 'true')
      await expect(overview.getByTestId(`team-attendance-row-${BERND.id}`)).toBeVisible()
      await expect(overview.getByTestId(`team-attendance-row-${ANNA.id}`)).toHaveCount(0)
      await attach(page, testInfo, `team-attendance-filter-present-de-${w}`)

      await overview.getByRole('button', { name: 'Fehlt' }).click()
      await expect(overview.getByTestId(`team-attendance-row-${ANNA.id}`)).toBeVisible()
      await expect(overview.getByTestId(`team-attendance-row-${BERND.id}`)).toHaveCount(0)
    })

    test('WHEN nobody is present THEN the present filter shows the empty state', async ({ page }, testInfo) => {
      await mockHr(page)
      await open(page)
      const overview = page.getByTestId('team-attendance-overview')

      await overview.getByRole('button', { name: 'Anwesend' }).click()
      await expect(overview.getByRole('button', { name: 'Anwesend' })).toHaveAttribute('aria-pressed', 'true')
      await expect(overview.getByText('Keine Mitarbeiter in dieser Ansicht.')).toBeVisible()
      await attach(page, testInfo, `team-attendance-empty-de-${w}`)
    })

    test('WHEN attendance fails to load THEN the German error alert shows', async ({ page }, testInfo) => {
      await mockHr(page, { failAttendance: true })
      await open(page)

      const alert = page.getByRole('alert').filter({ hasText: 'Anwesenheit nicht verfügbar' })
      await alert.scrollIntoViewIfNeeded()
      await expect(alert).toBeVisible()
      await expect(page.getByTestId(/^team-attendance-row-/)).toHaveCount(0)
      await attach(page, testInfo, `team-attendance-error-de-${w}`)
    })
  })
}
