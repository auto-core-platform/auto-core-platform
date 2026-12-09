import { test, expect, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEmptyPlanner } from './fixtures/hr-leave'

/**
 * AUT-1415: WHEN a leave booking is refused THEN the "Urlaub buchen" dialog shows the cause in German,
 * with the booked period for an overlap, and the flow logs no console or network errors besides the expected 4xx.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'
const LEAVE_URL = /\/api\/hr\/leave(\?|$)/
/** Booking POSTs of managers (/leave) and of self-booking (/me/leave): the refusals the flow expects. */
const REFUSABLE_BOOKING_URL = /\/api\/hr\/(me\/)?leave(\?|$)/

const workday = (weekday: number, isWorking: boolean) => ({
  weekday,
  isWorking,
  startTime: isWorking ? '08:00' : null,
  endTime: isWorking ? '17:35' : null,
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

type RefusedCase = {
  name: string
  status: number
  code: string
  params: Record<string, string>
  startOn: string
  endOn: string
  text: string
}

const CASES: RefusedCase[] = [
  {
    name: 'overlap',
    status: 409,
    code: 'LEAVE_OVERLAP',
    params: { startOn: '2026-12-21', endOn: '2026-12-31' },
    startOn: '2026-12-28',
    endOn: '2026-12-29',
    text: 'Überschneidet sich mit Urlaub 21.12.2026 – 31.12.2026.',
  },
  {
    name: 'no-balance',
    status: 409,
    code: 'LEAVE_INSUFFICIENT_BALANCE',
    params: { requestedHours: '16', remainingHours: '0' },
    startOn: '2026-12-14',
    endOn: '2026-12-15',
    text: 'Zu wenig Resturlaub: 16 Std. nötig, 0 Std. frei.',
  },
  {
    name: 'no-workdays',
    status: 400,
    code: 'LEAVE_NO_WORKDAYS',
    params: {},
    startOn: '2026-12-12',
    endOn: '2026-12-13',
    text: 'Keine Arbeitstage im Zeitraum.',
  },
]

async function mockLeavePage(page: Page, refused: RefusedCase) {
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
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  // AUT-1420: the sheet looks up holidays of the booking year; one holiday keeps the missing-holidays hint away.
  await mockEmptyPlanner(page)
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) =>
    route.fulfill(json({ data: [{ id: 'h-1', name: 'Neujahr', observedOn: '2026-01-01', repeatsAnnually: true, isClosed: true, openTime: null, closeTime: null, source: 'IMPORTED' }] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(schedule)))
  // AUT-1421: the dialog previews the range first; a bookable preview lets the server refusal under test happen.
  await page.route(/\/api\/hr\/leave\/preview/, (route) =>
    route.fulfill(json({ year: 2026, workdays: 2, minutesCharged: 1080, remainingBeforeMinutes: 12875, remainingAfterMinutes: 11795, bookable: true })),
  )
  await page.route(LEAVE_URL, (route) => {
    if (route.request().method() !== 'POST') return route.fulfill(json([]))
    return route.fulfill({
      status: refused.status,
      contentType: 'application/json',
      body: JSON.stringify({
        statusCode: refused.status,
        message: 'refused',
        code: refused.code,
        ...refused.params,
        params: refused.params,
      }),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
}

/** Console errors, page errors and failed or 4xx/5xx responses of the flow. */
function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    // The browser logs the expected refusal itself as "Failed to load resource".
    if (message.type() === 'error' && !REFUSABLE_BOOKING_URL.test(message.location().url)) problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    const expectedRefusal = response.request().method() === 'POST' && REFUSABLE_BOOKING_URL.test(response.url())
    if (response.status() >= 400 && !expectedRefusal) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function bookRefused(page: Page, refused: RefusedCase) {
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByRole('button', { name: '+ Urlaub' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Urlaub buchen' })).toBeVisible()
  await dialog.getByLabel('Beginn').fill(refused.startOn)
  await dialog.getByLabel('Ende').fill(refused.endOn)
  await dialog.getByRole('button', { name: '+ Urlaub' }).click()
  const alert = dialog.getByRole('alert')
  await expect(alert).toHaveText(refused.text)
  await expect(dialog).toBeVisible()
}

test.describe('Leave booking errors (AUT-1415)', () => {
  for (const refused of CASES) {
    test(`WHEN the booking is refused (${refused.code}) THEN the dialog shows the cause at 1280px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      const problems = watchForErrors(page)
      await mockLeavePage(page, refused)
      await bookRefused(page, refused)
      await testInfo.attach(`hr-leave-error-${refused.name}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  }

  test('WHEN an overlap is refused THEN the dialog shows the booked period at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = watchForErrors(page)
    await mockLeavePage(page, CASES[0])
    await bookRefused(page, CASES[0])
    await testInfo.attach('hr-leave-error-overlap-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
})

async function openRangeDialog(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  const problems = watchForErrors(page)
  await mockLeavePage(page, CASES[0])
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByRole('button', { name: '+ Urlaub' }).first().click()
  return { problems, dialog: page.getByRole('dialog') }
}

async function changeOnlyStart(dialog: Locator) {
  await dialog.getByLabel('Beginn').fill('2099-12-10')
  await expect(dialog.getByLabel('Ende')).toHaveValue('2099-12-10')
  await expect(dialog.getByLabel('Beginn')).toHaveValue('2099-12-10')
}

async function setEndBeforeStart(dialog: Locator) {
  await changeOnlyStart(dialog)
  await dialog.getByLabel('Ende').fill('2099-12-08')
  await expect(dialog.getByLabel('Ende')).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByText('Ende liegt vor Beginn.')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '+ Urlaub' })).toBeDisabled()
}

test.describe('Leave booking date range (AUT-1435)', () => {
  test('WHEN only the start is changed THEN the end follows at 1280px', async ({ page }, testInfo) => {
    const { problems, dialog } = await openRangeDialog(page, 1280, 800)
    await changeOnlyStart(dialog)
    await testInfo.attach('hr-leave-end-follows-start-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN only the start is changed THEN the end follows at 375px', async ({ page }, testInfo) => {
    const { problems, dialog } = await openRangeDialog(page, 375, 812)
    await changeOnlyStart(dialog)
    await testInfo.attach('hr-leave-end-follows-start-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN the end lies before the start THEN the field is flagged and booking is disabled at 1280px', async ({ page }, testInfo) => {
    const { problems, dialog } = await openRangeDialog(page, 1280, 800)
    await setEndBeforeStart(dialog)
    await testInfo.attach('hr-leave-end-before-start-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN the end lies before the start THEN the field is flagged and booking is disabled at 375px', async ({ page }, testInfo) => {
    const { problems, dialog } = await openRangeDialog(page, 375, 812)
    await setEndBeforeStart(dialog)
    await testInfo.attach('hr-leave-end-before-start-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
})

/**
 * AUT-1424: WHEN a non-admin books leave THEN the start cannot lie before today (tenant timezone);
 * WHEN an admin books THEN back-dating stays possible.
 */
const TODAY = '2026-12-07'
const SELF_LEAVE_URL = /\/api\/hr\/me\/leave(\?|$)/

async function asRole(page: Page, role: string) {
  await page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)
}

async function openBookingDialog(page: Page, refused: RefusedCase) {
  await page.clock.setFixedTime(new Date(`${TODAY}T08:00:00.000Z`))
  await mockLeavePage(page, refused)
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByRole('button', { name: '+ Urlaub' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Urlaub buchen' })).toBeVisible()
  return dialog
}

test.describe('Leave booking not in the past (AUT-1424)', () => {
  const startInPast: RefusedCase = {
    name: 'start-in-past',
    status: 400,
    code: 'LEAVE_START_IN_PAST',
    params: {},
    startOn: TODAY,
    endOn: TODAY,
    text: 'Beginn frühestens heute.',
  }

  test('WHEN a non-admin opens the dialog THEN the start date has today as minimum at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await asRole(page, 'SALES')
    const problems = watchForErrors(page)
    const dialog = await openBookingDialog(page, startInPast)

    const start = dialog.getByLabel('Beginn')
    await expect(start).toHaveAttribute('min', TODAY)
    await expect(start).toHaveValue(TODAY)
    await testInfo.attach('hr-leave-self-min-today-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN the server refuses a past start THEN the dialog shows the cause at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await asRole(page, 'SALES')
    const problems = watchForErrors(page)
    const dialog = await openBookingDialog(page, startInPast)
    await page.route(SELF_LEAVE_URL, (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({ statusCode: 400, message: 'refused', code: 'LEAVE_START_IN_PAST' }),
          })
        : route.fallback(),
    )

    await dialog.getByRole('button', { name: '+ Urlaub' }).click()
    await expect(dialog.getByRole('alert')).toHaveText(startInPast.text)
    await testInfo.attach('hr-leave-self-past-refused-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN an admin opens the dialog THEN back-dating stays possible at 1280px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await asRole(page, 'ADMIN')
    const problems = watchForErrors(page)
    const dialog = await openBookingDialog(page, startInPast)

    const start = dialog.getByLabel('Beginn')
    await expect(start).not.toHaveAttribute('min', /.+/)
    await start.fill('2026-11-23')
    await expect(start).toHaveValue('2026-11-23')
    await testInfo.attach('hr-leave-admin-backdate-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
})

