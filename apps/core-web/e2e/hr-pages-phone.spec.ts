import { test, expect, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { controlsShorterThan44, expectNoPageScroll, PHONE_WIDTHS } from './utils/phone-layout'

/**
 * AUT-769: Personal > Zeiterfassung and Urlaub fit a phone (no horizontal page scroll, clock-in reachable by tap),
 * and the remaining leave is shown compactly in German.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_EMPLOYEE_ID = '22222222-2222-4222-8222-222222222222'
const emptySummary = { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false }
const clock = { timezone: 'Europe/Vienna', state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [], summary: emptySummary }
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

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function mockHr(page: Page, options: { scheduleDelayMs?: number; meDelayMs?: number; leaveDelayMs?: number } = {}) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), async (route) => {
    if (options.meDelayMs) await wait(options.meDelayMs)
    await route.fulfill(
      json({
        employee: { id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: 12875,
        timezone: 'Europe/Vienna',
      }),
    )
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) => route.fulfill(json(clock)))
  await page.route(new RegExp(`/api/hr/attendance/${EMPLOYEE_ID}/clock`), (route) => route.fulfill(json(clock)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/attendance'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance\/summary/, (route) => route.fulfill(json(emptySummary)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), async (route) => {
    if (options.leaveDelayMs) await wait(options.leaveDelayMs)
    await route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [] }))
  })
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  // AUT-1421: the sheet previews the range; a bookable preview keeps this flow unchanged.
  await page.route(/\/api\/hr\/leave\/preview/, (route) =>
    route.fulfill(json({ year: 2026, workdays: 8, minutesCharged: 4320, remainingBeforeMinutes: 12875, remainingAfterMinutes: 8555, bookable: true })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}/inspection-evidence`), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), async (route) => {
    if (options.scheduleDelayMs) await wait(options.scheduleDelayMs)
    await route.fulfill(json(schedule))
  })
}

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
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

/** Waits until the toast is fully faded in, so the screenshot shows a readable receipt. */
async function expectToastSettled(toast: Locator) {
  await expect(toast).toBeVisible()
  await expect(toast).toHaveAttribute('data-visible', 'true')
  await expect(toast).toHaveCSS('opacity', '1')
}

const punchEvent = (type: string, employeeId: string, occurredAt: string) => ({
  id: 'evt-1',
  employeeId,
  type,
  source: 'SELF',
  occurredAt,
  createdAt: occurredAt,
  voided: false,
  needsReview: false,
})

test.describe('Clock confirmation on /hr/clock (AUT-1381)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('Kommen shows a receipt toast with the time', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockHr(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill(
          json({ state: 'CLOCKED_IN', event: punchEvent('CLOCK_IN', EMPLOYEE_ID, '2026-08-27T05:12:00.000Z') }),
        )
        return
      }
      await route.fulfill(json(clock))
    })
    await new AutoCorePage(page, '').navigate('/hr/clock')

    await page.getByRole('button', { name: 'Kommen' }).click()

    await expectToastSettled(page.locator('[data-sonner-toast]').filter({ hasText: 'Eingestempelt um 07:12' }))
    await testInfo.attach('hr-clock-punch-confirmation-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('Punch for another employee names the person in the receipt', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockHr(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
      route.fulfill(
        json({
          data: [
            { id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', isActive: true },
            { id: OTHER_EMPLOYEE_ID, name: 'Lukas Hofer', role: 'SERVICE_ADVISOR', isActive: true },
          ],
          meta: { total: 2, page: 1, limit: 100, pageCount: 1 },
        }),
      ),
    )
    await page.route(new RegExp(`/api/hr/attendance/${OTHER_EMPLOYEE_ID}/clock`), (route) =>
      route.fulfill(json({ ...clock, state: 'CLOCKED_IN' })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/attendance'), async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill(
          json({ state: 'PAUSED', event: punchEvent('PAUSE', OTHER_EMPLOYEE_ID, '2026-08-27T10:01:00.000Z') }),
        )
        return
      }
      await route.fulfill(json([]))
    })
    await new AutoCorePage(page, '').navigate('/hr/clock')

    await page.getByLabel('Mitarbeiter', { exact: true }).selectOption(OTHER_EMPLOYEE_ID)
    await page.getByRole('button', { name: 'Pause' }).click()

    await expectToastSettled(page.locator('[data-sonner-toast]').filter({ hasText: 'Lukas Hofer: Pause ab 12:01' }))
    await testInfo.attach('hr-clock-punch-other-employee-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })
})

test.describe('Personal pages on a phone (AUT-769)', () => {
  for (const width of PHONE_WIDTHS) {
    test(`Zeiterfassung: employee select and clock-in are reachable at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
      await mockHr(page)
      await new AutoCorePage(page, '').navigate('/hr/clock')

      const clockIn = page.getByRole('button', { name: 'Kommen' })
      await expect(clockIn).toBeVisible()
      const select = page.getByLabel('Mitarbeiter', { exact: true })
      await expect(select).toBeVisible()
      for (const control of [select, clockIn]) {
        const box = (await control.boundingBox())!
        expect(box.x, 'left edge').toBeGreaterThanOrEqual(0)
        expect(box.x + box.width, 'right edge').toBeLessThanOrEqual(width)
        expect(box.height, 'height').toBeGreaterThanOrEqual(44)
      }
      await expectNoPageScroll(page)
    })

    test(`Urlaub: no sideways scroll, month navigation and compact remaining leave at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
      await mockHr(page)
      await new AutoCorePage(page, '').navigate('/hr/leave')

      const next = page.getByRole('region', { name: 'Teamurlaub' }).getByRole('button', { name: 'Weiter' })
      await expect(next).toBeVisible()
      await expectNoPageScroll(page)
      const nextBox = (await next.boundingBox())!
      expect(nextBox.x + nextBox.width, 'Weiter right edge').toBeLessThanOrEqual(width)
      expect(nextBox.height, 'Weiter height').toBeGreaterThanOrEqual(44)

      // Days, in German, on one or two short lines: no minutes, no English.
      const badge = page.getByText(/^Rest \d{4}:/)
      await expect(badge).toBeVisible()
      await expect(badge).toContainText('Tage')
      await expect(badge).not.toContainText(/days|Min\./)
      expect((await badge.boundingBox())!.height, 'remaining leave badge height').toBeLessThanOrEqual(48)
      const header = page.getByRole('heading', { name: 'Urlaub', level: 2 })
      expect(await controlsShorterThan44(header.locator('xpath=ancestor::div[contains(@class,"justify-between")][1]')), 'header controls under 44px').toEqual([])
    })
  }

  for (const [name, options] of [
    ['the work schedule', { scheduleDelayMs: 1500 }],
    ['the profile (/hr/me)', { meDelayMs: 1500 }],
    ['the profile and the leave balance', { meDelayMs: 1500, leaveDelayMs: 800 }],
  ] as const) {
    test(`Urlaub: the remaining days never show a wrong number while ${name} is loading`, async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 812 })
      // Record every text the chip ever shows.
      await page.addInitScript(() => {
        const seen = new Set<string>()
        ;(window as unknown as { __chips: Set<string> }).__chips = seen
        new MutationObserver(() => {
          for (const node of document.querySelectorAll('span')) {
            if (node.textContent?.startsWith('Rest ')) seen.add(node.textContent)
          }
        }).observe(document, { childList: true, subtree: true, characterData: true })
      })
      await mockHr(page, options)
      await new AutoCorePage(page, '').navigate('/hr/leave')

      await expect(page.getByText(/^Rest \d{4}:/).first()).toContainText('25 Tage', { timeout: 10_000 })
      const seen = await page.evaluate(() => [...(window as unknown as { __chips: Set<string> }).__chips])
      // Only the final number is ever shown: no minutes, no guessed 26,8, no 0.
      expect(seen.map((text) => text.replace(/\d{4}/, 'YYYY')), 'texts the chip showed').toEqual(['Rest YYYY: ≈ 25 Tage'])
    })
  }

  test('Zeiterfassung: on a desktop the select and the punch buttons stay in the header row, right of the title', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockHr(page)
    await new AutoCorePage(page, '').navigate('/hr/clock')

    const title = (await page.getByRole('heading', { name: 'Zeiterfassung', level: 2 }).boundingBox())!
    const select = (await page.getByLabel('Mitarbeiter', { exact: true }).boundingBox())!
    expect(select.x, 'select right of the title').toBeGreaterThan(title.x + title.width)
    expect(select.y, 'select in the title row').toBeLessThan(title.y + 80)
  })

  for (const [width, height] of [[768, 1024], [1024, 768], [1440, 900]] as const) {
    test(`AUT-1376: Zeiterfassung punch bar has no sideways scroll and shows all four buttons at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      const problems: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console: ${message.text()}`)
      })
      page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
      page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
      await mockHr(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
      await new AutoCorePage(page, '').navigate('/hr/clock')

      await expect(page.getByRole('button', { name: 'Kommen' })).toBeVisible()
      for (const name of ['Kommen', 'Pause', 'Arzt', 'Gehen']) {
        const button = page.getByRole('button', { name, exact: true })
        await expect(button).toBeVisible()
        const box = (await button.boundingBox())!
        expect(box.x, `${name} left edge`).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width, `${name} right edge`).toBeLessThanOrEqual(width)
        if (width < 1024) expect(box.height, `${name} height`).toBeGreaterThanOrEqual(44)
      }
      await expectNoPageScroll(page)
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`hr-clock-punch-bar-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('AUT-708: WHEN Cmd+K runs book leave on /hr/leave THEN the booking sheet opens at 1280px and 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockHr(page)
    await new AutoCorePage(page, '').navigate('/hr/leave')

    await expect(page.getByRole('button', { name: '+ Urlaub' })).toBeVisible()
    await page.keyboard.press('Control+k')
    const palette = page.getByRole('dialog')
    await expect(palette).toBeVisible()
    await palette.getByText('+ Urlaub').click()

    const sheetHeading = page.getByRole('heading', { name: 'Urlaub buchen' })
    await expect(sheetHeading).toBeVisible()
    await testInfo.attach('hr-leave-palette-sheet-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(sheetHeading).toBeVisible()
    await testInfo.attach('hr-leave-palette-sheet-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-1280: WHEN own leave is listed THEN "Mein Urlaub" shows no employee id at 1280px and 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockHr(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
      route.fulfill(
        json({
          year: 2026,
          allowanceMinutes: 12875,
          carryoverMinutes: 0,
          remainingMinutes: 12875,
          bookings: [
            {
              id: 'leave-1',
              employeeId: EMPLOYEE_ID,
              employee: { id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC' },
              startOn: '2026-12-14',
              endOn: '2026-12-18',
              status: 'BOOKED',
              minutesCharged: 2550,
              note: null,
              createdAt: '2026-08-01T00:00:00.000Z',
              updatedAt: '2026-08-01T00:00:00.000Z',
            },
          ],
        }),
      ),
    )
    const problems = watchForErrors(page)
    await new AutoCorePage(page, '').navigate('/hr/leave')
    const row = page.locator('[data-row-id="leave-1"]')
    await expect(row).toBeVisible()
    await expect(page.getByText(EMPLOYEE_ID)).toHaveCount(0)
    await expect(page.getByRole('columnheader', { name: /Mitarbeiter/ })).toHaveCount(0)
    await testInfo.attach('hr-leave-own-no-employee-id-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(row).toBeVisible()
    await expect(page.getByText(EMPLOYEE_ID)).toHaveCount(0)
    await expect(row).toContainText('2026')
    await testInfo.attach('hr-leave-own-no-employee-id-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems, 'console, page and request errors').toEqual([])
  })

  test('AUT-708: WHEN Cmd+K cancels a leave booking THEN the registry confirm opens at 1280px and 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockHr(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
      route.fulfill(
        json({
          year: 2026,
          allowanceMinutes: 12875,
          carryoverMinutes: 0,
          remainingMinutes: 12875,
          bookings: [
            {
              id: 'leave-1',
              employeeId: EMPLOYEE_ID,
              startOn: '2026-12-20',
              endOn: '2026-12-21',
              status: 'BOOKED',
              minutesCharged: 1030,
              note: 'Trip',
              createdAt: '2026-08-01T00:00:00.000Z',
              updatedAt: '2026-08-01T00:00:00.000Z',
            },
          ],
        }),
      ),
    )
    await new AutoCorePage(page, '').navigate('/hr/leave')
    await page.locator('[data-row-id="leave-1"]').click({ button: 'right' })
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+k')
    const palette = page.getByRole('dialog')
    await palette.locator('[data-action-id="hrLeave.cancel"]').click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm.getByText('Urlaub stornieren')).toBeVisible()
    await expect(confirm.getByText('Diese Urlaubsbuchung wirklich stornieren?')).toBeVisible()
    await testInfo.attach('hr-leave-cancel-confirm-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(confirm.getByText('Urlaub stornieren')).toBeVisible()
    await testInfo.attach('hr-leave-cancel-confirm-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-708: WHEN a member has no employee record THEN Cmd+K omits leave actions', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
    await mockHr(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 403, code: 'HTTP_403', message: 'Forbidden' }),
      }),
    )
    await new AutoCorePage(page, '').navigate('/hr/leave')
    await expect(page.getByText('Kein Mitarbeiterdatensatz verknüpft')).toBeVisible()
    await page.keyboard.press('Control+k')
    const palette = page.getByRole('dialog')
    await expect(palette).toBeVisible()
    await expect(palette.getByText('+ Urlaub')).toHaveCount(0)
    await expect(palette.getByText('Weiter')).toHaveCount(0)
    await testInfo.attach('hr-leave-missing-employee-palette-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-708: WHEN the role cannot create employees THEN Cmd+K hides Mitarbeiter anlegen', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'DEMO'))
    await mockHr(page)
    await new AutoCorePage(page, '').navigate('/hr/employees')
    await expect(page.getByRole('heading', { name: 'Mitarbeiter', level: 2 })).toBeVisible()
    await expect(page.getByRole('button', { name: '+ Mitarbeiter' })).toHaveCount(0)
    await page.keyboard.press('Control+k')
    const palette = page.getByRole('dialog')
    await expect(palette).toBeVisible()
    await expect(palette.getByText('+ Mitarbeiter')).toHaveCount(0)
    await testInfo.attach('hr-employees-readonly-palette-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(palette.getByText('+ Mitarbeiter')).toHaveCount(0)
    await testInfo.attach('hr-employees-readonly-palette-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  for (const [width, height] of [[1440, 900], [768, 1024], [390, 844]] as const) {
    test(`AUT-1403: WHEN the name is tapped THEN the employee detail opens at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'OWNER'))
      const problems = watchForErrors(page)
      await mockHr(page)
      await new AutoCorePage(page, '').navigate('/hr/employees')
      const nameButton = page.getByRole('button', { name: 'Max Mechaniker', exact: true })
      expect(await controlsShorterThan44(nameButton.locator('..'))).toEqual([])
      await nameButton.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Max Mechaniker')
      expect(problems).toEqual([])
      await testInfo.attach(`hr-employee-detail-opened-by-name-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('AUT-1403: WHEN Details is chosen in the row menu THEN the employee detail opens at 390px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'OWNER'))
    const problems = watchForErrors(page)
    await mockHr(page)
    await new AutoCorePage(page, '').navigate('/hr/employees')
    await page.getByRole('button', { name: /Zeilenaktionen|Aktionen für/ }).first().click()
    await page.getByRole('menuitem', { name: 'Details', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Max Mechaniker')
    expect(problems).toEqual([])
    await testInfo.attach('hr-employee-detail-opened-by-menu-de-390', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-1375: later attendance event', () => {
  const laterEvent = { error: 'Conflict', code: 'HR_ATTENDANCE_LATER_EVENT_EXISTS', statusCode: 409 }
  const clockedIn = { ...clock, state: 'CLOCKED_IN' }

  for (const [kind, width] of [['self', 375], ['employee', 1280]] as const) {
    test(`WHEN a later event exists and ${kind} Pause is clicked THEN the DE conflict toast shows and no other errors occur`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const problems: string[] = []
      // Console "Failed to load resource" lines carry no URL, so failed responses are checked per URL:
      // only the expected POST 409 may fail on the HR endpoints (unrelated shell calls are out of scope).
      page.on('pageerror', (error) => problems.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(message.text())
      })
      page.on('requestfailed', (request) => problems.push(request.url()))
      page.on('response', (response) => {
        const request = response.request()
        const expected = request.method() === 'POST' && response.status() === 409
        if (response.url().includes('/api/hr/') && response.status() >= 400 && !expected) {
          problems.push(`${response.status()} ${response.url()}`)
        }
      })
      await mockHr(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify(laterEvent) })
          : route.fulfill(json(clockedIn)),
      )
      await page.route(new RegExp(`/api/hr/attendance/${EMPLOYEE_ID}/clock`), (route) => route.fulfill(json(clockedIn)))
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/attendance'), (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify(laterEvent) })
          : route.fulfill(json([])),
      )
      // A second employee, so the Werkstattleiter punches for someone else (not the self path).
      await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
        route.fulfill(
          json({
            data: [
              { id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', isActive: true },
              { id: OTHER_EMPLOYEE_ID, name: 'Lukas Hofer', role: 'MECHANIC', isActive: true },
            ],
            meta: { total: 2, page: 1, limit: 100, pageCount: 1 },
          }),
        ),
      )
      await page.route(new RegExp(`/api/hr/attendance/${OTHER_EMPLOYEE_ID}/clock`), (route) => route.fulfill(json(clockedIn)))
      await page.route(new RegExp(`/api/hr/employees/${OTHER_EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(schedule)))
      await new AutoCorePage(page, '').navigate('/hr/clock')

      if (kind === 'employee') {
        await page.getByLabel('Mitarbeiter', { exact: true }).selectOption(OTHER_EMPLOYEE_ID)
        await expect(page.getByRole('button', { name: 'Pause' })).toBeEnabled()
      }
      const punchUrl = page
        .waitForResponse((r) => r.request().method() === 'POST' && r.status() === 409)
        .then((r) => new URL(r.url()).pathname)
      await page.getByRole('button', { name: 'Pause' }).click()

      expect(await punchUrl).toBe(kind === 'self' ? '/api/hr/me/clock' : '/api/hr/attendance')
      const toast = page.locator('[data-sonner-toast]').filter({ hasText: /spätere Stempelung/ })
      await expect(toast).toBeVisible()
      // Sonner fades the toast in; screenshot only once it is fully opaque.
      await expect(toast).toHaveCSS('opacity', '1')
      await testInfo.attach(`hr-clock-later-event-toast-${kind}-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(problems, 'unexpected console/network errors').toEqual([])
    })
  }
})

test.describe('AUT-1380: stale clock state after a conflicting punch', () => {
  const lastEvent = {
    id: 'evt-1',
    type: 'CLOCK_IN',
    source: 'SELF',
    occurredAt: '2026-12-08T06:12:00.000Z',
    note: null,
  }
  const clockedIn = { timezone: 'Europe/Vienna', state: 'CLOCKED_IN', lastEvent, todayEvents: [lastEvent] }
  const conflictFor = (employeeName: string) => ({
    error: 'Conflict',
    statusCode: 409,
    code: 'HR_ATTENDANCE_INVALID_TRANSITION',
    employeeName,
    currentState: 'CLOCKED_IN',
    since: lastEvent.occurredAt,
  })

  for (const kind of ['self', 'employee'] as const) {
    for (const width of [375, 1280]) {
      test(`WHEN the state is stale and ${kind} Kommen is clicked THEN the bar shows Eingestempelt and the toast names person and state (${width}px)`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 812 })
        const personName = kind === 'self' ? 'Max Mechaniker' : 'Sabine Kern'
        const problems: string[] = []
        page.on('pageerror', (error) => problems.push(error.message))
        page.on('console', (message) => {
          if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(message.text())
        })
        page.on('response', (response) => {
          const expected = response.request().method() === 'POST' && response.status() === 409
          if (response.url().includes('/api/hr/') && response.status() >= 400 && !expected) {
            problems.push(`${response.status()} ${response.url()}`)
          }
        })
        await mockHr(page)
        let punched = false
        // Clocked in elsewhere: GETs before the 409 are stale, GETs after it are fresh.
        const stateJson = () => json(punched ? clockedIn : clock)
        const conflict = (route: import('@playwright/test').Route) => {
          punched = true
          return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify(conflictFor(personName)) })
        }
        await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
          route.request().method() === 'POST' ? conflict(route) : route.fulfill(stateJson()),
        )
        await page.route(AutoCorePage.apiRouteMatcher('/api/hr/attendance'), (route) =>
          route.request().method() === 'POST' ? conflict(route) : route.fulfill(json([])),
        )
        await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
          route.fulfill(
            json({
              data: [
                { id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', isActive: true },
                { id: OTHER_EMPLOYEE_ID, name: 'Sabine Kern', role: 'MECHANIC', isActive: true },
              ],
              meta: { total: 2, page: 1, limit: 100, pageCount: 1 },
            }),
          ),
        )
        await page.route(new RegExp(`/api/hr/attendance/${OTHER_EMPLOYEE_ID}/clock`), (route) => route.fulfill(stateJson()))
        await page.route(new RegExp(`/api/hr/employees/${OTHER_EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(schedule)))
        await new AutoCorePage(page, '').navigate('/hr/clock')
        if (kind === 'employee') {
          await page.getByLabel('Mitarbeiter', { exact: true }).selectOption(OTHER_EMPLOYEE_ID)
          await expect(page.getByRole('button', { name: 'Kommen' })).toBeEnabled()
        }

        await page.getByRole('button', { name: 'Kommen' }).click()

        const toast = page.locator('[data-sonner-toast]').filter({ hasText: new RegExp(`${personName}: bereits Eingestempelt \\(seit \\d{2}:\\d{2}\\)`) })
        await expect(toast).toBeVisible()
        await expect(toast).toHaveCSS('opacity', '1')
        await expect(page.getByTestId('hr-clock-header').getByText('Eingestempelt')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Kommen' })).toBeDisabled()
        await testInfo.attach(`hr-clock-stale-state-reloaded-${kind}-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
        expect(problems, 'unexpected console/network errors').toEqual([])
      })
    }
  }
})
