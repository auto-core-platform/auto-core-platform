import { test, expect, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'

/**
 * AUT-1382: /hr/clock shows work, break and doctor time as h:mm per day, the running time while clocked in and a
 * hint when more than 6 h of work come with less than 30 minutes of break (AUT-3009). The totals come from the server (mocked here with the 05.12. example:
 * 07:20-12:00 and 12:30-17:00 = 9:10 h work, 0:30 h break).
 */
const ZONE = 'Europe/Vienna'
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

type Summary = { workMinutes: number; pauseMinutes: number; doctorMinutes: number; runningSince: string | null; breakMissing: boolean; leaveDayPart?: string | null; leaveConflict?: boolean }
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

type MockOptions = { own: Summary; manager: Summary | 'error' | Record<string, Summary>; state?: string; events?: unknown[]; summaryRequests?: string[]; leaveBlocksClockIn?: boolean }

async function mockHr(page: Page, options: MockOptions) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(json({ employee: { id: EMPLOYEE_ID, name: 'Thomas Brunner', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 }, clockState: 'CLOCKED_OUT', remainingLeaveMinutes: 12875, timezone: ZONE })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ timezone: ZONE, state: options.state ?? 'CLOCKED_OUT', lastEvent: null, todayEvents: options.events ?? [], summary: options.own, leaveBlocksClockIn: options.leaveBlocksClockIn ?? false })),
  )
  await page.route(new RegExp(`/api/hr/attendance/${EMPLOYEE_ID}/clock`), (route) =>
    route.fulfill(json({ timezone: ZONE, state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [], summary: options.own })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance\/day-totals/, (route) => route.fulfill(json([])))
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
]) {
  const w = viewport.width
  test.describe(`Zeiterfassung day summary at ${w}px (AUT-1382)`, () => {
    test.use({ viewport })

    test('WHEN the employee is clocked in THEN the running time since Kommen and the missing-break hint show', async ({ page }, testInfo) => {
      const since = new Date(Date.now() - 400 * 60_000).toISOString()
      const running: Summary = { workMinutes: 400, pauseMinutes: 0, doctorMinutes: 0, runningSince: since, breakMissing: true }
      await mockHr(page, { own: running, manager: running, state: 'CLOCKED_IN' })
      await new AutoCorePage(page, '').navigate('/hr/clock')

      await expect(page.getByTestId('summary-running').first()).toContainText('Läuft seit')
      await expect(page.getByTestId('summary-running').first()).toContainText('6:40 h')
      await expect(page.getByTestId('summary-break-missing').first()).toContainText('Pause zu kurz: 0:00 von 0:30 h')
      await revealCentered(page.getByTestId('attendance-day-summary').first())
      await expectNoPageScroll(page)
      await testInfo.attach(`hr-clock-day-summary-running-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    for (const { name, workMinutes, pauseMinutes, breakMissing, hint } of [
      { name: 'one-minute-break', workMinutes: 600, pauseMinutes: 1, breakMissing: true, hint: 'Pause zu kurz: 0:01 von 0:30 h' },
      { name: 'break-29-minutes', workMinutes: 600, pauseMinutes: 29, breakMissing: true, hint: 'Pause zu kurz: 0:29 von 0:30 h' },
      { name: 'break-30-minutes', workMinutes: 600, pauseMinutes: 30, breakMissing: false, hint: null },
      { name: 'exactly-six-hours', workMinutes: 360, pauseMinutes: 0, breakMissing: false, hint: null },
    ]) {
      test(`WHEN the day has ${workMinutes} work and ${pauseMinutes} break minutes THEN ${hint ? 'the short-break hint shows' : 'no hint shows'} (AUT-3009)`, async ({ page }, testInfo) => {
        const day: Summary = { workMinutes, pauseMinutes, doctorMinutes: 0, runningSince: null, breakMissing }
        await mockHr(page, { own: day, manager: day })
        await new AutoCorePage(page, '').navigate('/hr/clock')

        await expect(page.getByTestId('summary-work').first()).toContainText(workMinutes === 600 ? '10:00 h' : '6:00 h')
        if (hint) await expect(page.getByTestId('summary-break-missing').first()).toHaveText(hint)
        else await expect(page.getByTestId('summary-break-missing')).toHaveCount(0)
        await revealCentered(page.getByTestId('attendance-day-summary').first())
        await testInfo.attach(`hr-clock-day-summary-${name}-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }

    test('WHEN a day has no events THEN all totals are 0:00 h and no hint shows', async ({ page }, testInfo) => {
      await mockHr(page, { own: emptyDay, manager: emptyDay })
      await new AutoCorePage(page, '').navigate('/hr/clock')

      await expect(page.getByTestId('summary-work').first()).toContainText('0:00 h')
      await expect(page.getByTestId('summary-running')).toHaveCount(0)
      await expect(page.getByTestId('summary-break-missing')).toHaveCount(0)
      await revealCentered(page.getByTestId('attendance-day-summary').first())
      await testInfo.attach(`hr-clock-day-summary-empty-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
    test('WHEN the manager selects 05.12. THEN the request carries day and employee and 9:10 h / 0:30 h show', async ({ page }, testInfo) => {
      const requests: string[] = []
      await mockHr(page, { own: emptyDay, manager: { '2026-12-05': closedDay }, summaryRequests: requests })
      await new AutoCorePage(page, '').navigate('/hr/clock')
      await expect(page.getByTestId('summary-work').last()).toContainText('0:00 h')

      await page.getByLabel('Anwesenheitstag').fill('05.12.2026')

      await expect.poll(() => requests).toContain(`day=2026-12-05&employeeId=${EMPLOYEE_ID}`)
      const manager = page.getByTestId('attendance-day-summary').last()
      await expect(manager.getByTestId('summary-work')).toContainText('9:10 h')
      await expect(manager.getByTestId('summary-pause')).toContainText('0:30 h')
      await revealCentered(manager)
      await testInfo.attach(`hr-clock-day-summary-past-day-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

/** Collects console errors, page errors, failed requests and HTTP >= 400 responses of one flow. */
function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  const w = viewport.width
  test.describe(`Zeiterfassung day stepper at ${w}px (AUT-1388)`, () => {
    test.use({ viewport })

    test('WHEN the manager clicks Vortag, Folgetag and Heute THEN the day changes by one, the field shows TT.MM.JJJJ and no console or network errors occur', async ({ page }, testInfo) => {
      const requests: string[] = []
      const problems = watchForErrors(page)
      await mockHr(page, { own: emptyDay, manager: { '2026-12-05': closedDay }, summaryRequests: requests })
      await new AutoCorePage(page, '').navigate('/hr/clock')
      const field = page.getByLabel('Anwesenheitstag')
      const today = await field.inputValue()
      expect(today).toMatch(/^\d{2}\.\d{2}\.\d{4}$/)

      await field.fill('06.12.2026')
      await page.getByRole('button', { name: 'Vortag' }).click()
      await expect(field).toHaveValue('05.12.2026')
      await expect(page).toHaveURL(/day=2026-12-05/)
      await expect.poll(() => requests).toContain(`day=2026-12-05&employeeId=${EMPLOYEE_ID}`)
      const manager = page.getByTestId('attendance-day-summary').last()
      await expect(manager.getByTestId('summary-work')).toContainText('9:10 h')
      await revealCentered(manager)
      await testInfo.attach(`hr-clock-day-stepper-previous-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: 'Folgetag' }).click()
      await expect(field).toHaveValue('06.12.2026')
      await page.getByRole('button', { name: 'Heute', exact: true }).click()
      await expect(field).toHaveValue(today)
      await expect(page.getByRole('button', { name: 'Heute', exact: true })).toBeDisabled()
      expect(problems).toEqual([])
    })
  })
}

/** AUT-2685: booked leave blocks clock-in (reason under the button) and the day summary names the leave + work conflict. */
for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  const w = viewport.width
  test.describe(`Zeiterfassung on a leave day at ${w}px (AUT-2685)`, () => {
    test.use({ viewport })

    test('WHEN leave is booked for today THEN Kommen is disabled and the reason shows under the button', async ({ page }, testInfo) => {
      await mockHr(page, { own: emptyDay, manager: emptyDay, leaveBlocksClockIn: true })
      await new AutoCorePage(page, '').navigate('/hr/clock')

      const clockIn = page.getByRole('button', { name: 'Kommen' }).first()
      await expect(clockIn).toBeDisabled()
      const reason = page.getByTestId('disabled-reason').first()
      await expect(reason).toHaveText('Urlaub gebucht: Kommen nicht möglich.')
      await expect(clockIn).toHaveAttribute('aria-describedby', 'punch-clock-in-leave-reason')
      await revealCentered(reason)
      await expectNoPageScroll(page)
      await testInfo.attach(`hr-clock-leave-day-clock-in-blocked-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN no leave is booked THEN Kommen is enabled and no reason line shows', async ({ page }, testInfo) => {
      await mockHr(page, { own: emptyDay, manager: emptyDay })
      await new AutoCorePage(page, '').navigate('/hr/clock')

      await expect(page.getByRole('button', { name: 'Kommen' }).first()).toBeEnabled()
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
      await testInfo.attach(`hr-clock-no-leave-clock-in-enabled-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a day has leave and worked time THEN the day summary shows the conflict Abwesenheit + Arbeit', async ({ page }, testInfo) => {
      const conflict: Summary = { ...closedDay, leaveDayPart: 'FULL', leaveConflict: true }
      await mockHr(page, { own: emptyDay, manager: conflict })
      await new AutoCorePage(page, '').navigate('/hr/clock')

      const manager = page.getByTestId('attendance-day-summary').last()
      await expect(manager.getByTestId('summary-leave-conflict')).toHaveText('Abwesenheit + Arbeit an diesem Tag.')
      await expect(manager.getByTestId('summary-work')).toContainText('9:10 h')
      await revealCentered(manager)
      await testInfo.attach(`hr-clock-leave-work-conflict-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

test.describe('Zeiterfassung working time limits at 375px (AUT-3010)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN the manager opens Grenzwerte THEN the preset limits fit the phone without page scroll', async ({ page }, testInfo) => {
    const profile = {
      dailyMaxMinutes: 720, weeklyMaxMinutes: 3600, averageMaxMinutes: 2880, averageWeeks: 17, restMinMinutes: 660,
      breakAfterMinutes: 360, breakMinMinutes: 30, longBreakAfterMinutes: null, longBreakMinMinutes: null,
    }
    await mockHr(page, { own: emptyDay, manager: emptyDay })
    await page.route(/\/api\/hr\/attendance\/rules/, (route) =>
      route.fulfill(json({ country: 'AT', adult: profile, youth: profile, adultDefault: profile, youthDefault: profile, youthEmployees: [] })),
    )
    await new AutoCorePage(page, '').navigate('/hr/clock?view=rules')

    await expect(page.getByTestId('attendance-rules-adult').getByLabel('Arbeit am Tag (h)')).toHaveValue('12')
    await expectNoPageScroll(page)
    await testInfo.attach('hr-clock-working-time-limits-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

/** AUT-3021: without attendance rights (SALES) /hr/clock shows the own past days and the month total, read only. */
test.describe('Zeiterfassung own days for SALES at 375px (AUT-3021)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN SALES opens /hr/clock THEN own days and the month total show and no team data is requested', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
    await mockHr(page, { own: emptyDay, manager: emptyDay })
    const teamRequests: string[] = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/hr/attendance')) teamRequests.push(request.url())
    })
    // The day comes from the requested range, so the test holds on any date.
    const firstOfRange = (url: string) => new URL(url).searchParams.get('from') ?? ''
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/attendance/events'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/attendance/day-totals'), (route) =>
      route.fulfill(json([{ employeeId: EMPLOYEE_ID, day: firstOfRange(route.request().url()), ...closedDay, incomplete: false, shifts: [{ startAt: `${firstOfRange(route.request().url())}T06:00:00.000Z`, endAt: `${firstOfRange(route.request().url())}T15:40:00.000Z`, workMinutes: 550, pauseMinutes: 30, doctorMinutes: 0, running: false }] }])),
    )
    await new AutoCorePage(page, '').navigate('/hr/clock')

    await expect(page.getByRole('heading', { name: 'Meine Tage' })).toBeVisible()
    await expect(page.getByTestId('my-month-work')).toContainText('9:10 h')
    await expect(page.getByTestId(/^my-day-/)).toHaveCount(1)
    await revealCentered(page.getByTestId(/^my-day-/))
    await expectNoPageScroll(page)
    expect(teamRequests).toEqual([])
    await testInfo.attach('hr-clock-own-days-sales-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
