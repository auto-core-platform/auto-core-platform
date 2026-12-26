import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockPlannedOrders, mockBookablePreview, mockLeaveApprovalDefaults } from './fixtures/hr-leave'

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
  await mockLeaveApprovalDefaults(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  // AUT-1420: the sheet looks up holidays of the booking year; one holiday keeps the missing-holidays hint away.
  await mockPlannedOrders(page)
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) =>
    route.fulfill(json({ data: [{ id: 'h-1', name: 'Neujahr', observedOn: '2026-01-01', repeatsAnnually: true, isClosed: true, openTime: null, closeTime: null, source: 'IMPORTED' }] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(schedule)))
  // The preview is only a precondition here: the refusals below come from the booking itself, also for weekend ranges.
  await mockBookablePreview(page, { everyDay: true })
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
  await expect(dialog.getByRole('heading', { name: 'Abwesenheit buchen' })).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Beginn', exact: true }).fill(refused.startOn)
  await dialog.getByRole('textbox', { name: 'Ende', exact: true }).fill(refused.endOn)
  await dialog.getByRole('button', { name: 'Buchen' }).click()
  const alert = dialog.getByRole('alert')
  await expect(alert).toHaveText(refused.text)
  await expect(dialog).toBeVisible()
}

test.describe('Leave booking errors (AUT-1415)', () => {
  for (const refused of [
{
    name: 'overlap',
    status: 409,
    code: 'LEAVE_OVERLAP',
    params: { startOn: '2026-12-21', endOn: '2026-12-31' },
    startOn: '2026-12-28',
    endOn: '2026-12-29',
    text: 'Überschneidet sich mit Urlaub 21.12.2026 – 31.12.2026.',
  },
]) {
    test(`WHEN the booking is refused (${refused.code}) THEN the dialog shows the cause at 1280px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      const problems = watchForErrors(page)
      await mockLeavePage(page, refused)
      await bookRefused(page, refused)
      await testInfo.attach(`hr-leave-error-${refused.name}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  }

  test('WHEN no work schedule covers the day (AUT-2392) THEN the dialog names the date at 1280px', async ({ page }, testInfo) => {
    const refused: RefusedCase = {
      name: 'no-work-schedule',
      status: 400,
      code: 'LEAVE_NO_WORK_SCHEDULE',
      params: { date: '2026-12-01' },
      startOn: '2026-12-01',
      endOn: '2026-12-02',
      text: 'Kein Arbeitszeitmodell am 01.12.2026 – Modell oder Eintrittsdatum ergänzen.',
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    const problems = watchForErrors(page)
    await mockLeavePage(page, refused)
    await bookRefused(page, refused)
    await testInfo.attach('hr-leave-error-no-work-schedule-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN the start lies before the hire date (AUT-2285) THEN the dialog shows the date as 04.01.2027 at 1280px', async ({ page }, testInfo) => {
    const refused: RefusedCase = {
      name: 'before-hire-date',
      status: 400,
      code: 'LEAVE_BEFORE_HIRE_DATE',
      params: { hiredOn: '2027-01-04' },
      startOn: '2026-12-21',
      endOn: '2026-12-22',
      text: 'Urlaub kann nicht vor dem Eintrittsdatum (04.01.2027) beginnen.',
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    const problems = watchForErrors(page)
    await mockLeavePage(page, refused)
    await bookRefused(page, refused)
    await testInfo.attach('hr-leave-error-before-hire-date-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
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

async function openBookingDialog(page: Page, refused: RefusedCase, heading = 'Abwesenheit buchen') {
  await page.clock.setFixedTime(new Date(`${TODAY}T08:00:00.000Z`))
  await mockLeavePage(page, refused)
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByRole('button', { name: '+ Urlaub' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: heading })).toBeVisible()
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

  test('WHEN the server refuses a past start THEN the dialog shows the cause at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await asRole(page, 'SALES')
    const problems = watchForErrors(page)
    const dialog = await openBookingDialog(page, startInPast, 'Eigenen Urlaub eintragen')
    await expect(dialog.getByText('Ab heute, wird vom Resturlaub abgezogen.')).toBeVisible()
    await expect(dialog.getByText('Abwesenheit für einen Mitarbeiter buchen.')).toHaveCount(0)
    await expect(dialog.getByText('Mitarbeiter', { exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Buchen' })).toHaveCount(0)
    await expect(dialog.getByRole('textbox', { name: 'Beginn', exact: true })).toBeFocused()
    await testInfo.attach('hr-leave-self-sales-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await test.step('start date has today as minimum', async () => {
      const start = dialog.getByRole('textbox', { name: 'Beginn', exact: true })
      await expect(start).toHaveValue('07.12.2026')
      await start.fill('06.12.2026')
      await expect(start).toHaveAttribute('aria-invalid', 'true')
      await start.fill('07.12.2026')
      await expect(start).not.toHaveAttribute('aria-invalid', 'true')
      await testInfo.attach('hr-leave-self-min-today-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })

    await test.step('server refuses a past start', async () => {
      await page.route(SELF_LEAVE_URL, (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({
              status: 400,
              contentType: 'application/json',
              body: JSON.stringify({ statusCode: 400, message: 'refused', code: 'LEAVE_START_IN_PAST' }),
            })
          : route.fallback(),
      )

      await dialog.getByRole('button', { name: 'Eintragen', exact: true }).click()
      await expect(dialog.getByRole('alert')).toHaveText(startInPast.text)
      await testInfo.attach('hr-leave-self-past-refused-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  })

  test('WHEN an admin opens the dialog THEN back-dating stays possible at 1280px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await asRole(page, 'ADMIN')
    const problems = watchForErrors(page)
    const dialog = await openBookingDialog(page, startInPast)
    await expect(dialog.getByText('Abwesenheit für einen Mitarbeiter buchen.')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Buchen' })).toBeVisible()
    await testInfo.attach('hr-leave-admin-dialog-unchanged-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    const start = dialog.getByRole('textbox', { name: 'Beginn', exact: true })
    await start.fill('23.11.2026')
    await expect(start).toHaveValue('23.11.2026')
    await expect(start).not.toHaveAttribute('aria-invalid', 'true')
    await testInfo.attach('hr-leave-admin-backdate-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
})

test.describe('AUT-2593 absence dialog: footer button, first-field focus, neutral title', () => {
  const noRefusal: RefusedCase = { name: 'none', status: 400, code: 'LEAVE_START_IN_PAST', params: {}, startOn: TODAY, endOn: TODAY, text: '' }
  const texts = {
    de: { title: 'Abwesenheit buchen', description: 'Abwesenheit für einen Mitarbeiter buchen.', submit: 'Buchen', employee: 'Mitarbeiter', type: 'Art' },
    en: { title: 'Book absence', description: 'Book absence for an employee.', submit: 'Book', employee: 'Employee', type: 'Type' },
  }
  for (const width of [375, 1280]) {
    for (const language of ['de', 'en'] as const) {
      test(`WHEN an admin opens the dialog THEN ${language} title, focus on the first field and the button at the bottom (${width}px)`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 812 })
        await asRole(page, 'ADMIN')
        if (language === 'en') await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
        const problems = watchForErrors(page)
        await page.clock.setFixedTime(new Date(`${TODAY}T08:00:00.000Z`))
        await mockLeavePage(page, noRefusal)
        await new AutoCorePage(page, '').navigate('/hr/leave')
        await page.getByRole('button', { name: language === 'en' ? '+ Leave' : '+ Urlaub' }).first().click()
        const dialog = page.getByRole('dialog')
        const t = texts[language]
        await expect(dialog.getByRole('heading', { name: t.title })).toBeVisible()
        await expect(dialog.getByText(t.description)).toBeVisible()
        await expect(dialog.getByLabel(t.employee, { exact: true })).toBeFocused()
        const submit = dialog.getByRole('button', { name: t.submit, exact: true })
        await expect(submit).toBeVisible()
        const form = (await dialog.locator('#leave-booking-form').boundingBox())!
        const button = (await submit.boundingBox())!
        expect(button.y).toBeGreaterThan(form.y + form.height - 1)
        expect(button.height).toBeGreaterThanOrEqual(44)
        await testInfo.attach(`hr-absence-dialog-footer-button-${language}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

        // The title does not depend on the chosen type (R28).
        await dialog.getByLabel(t.type, { exact: true }).selectOption('SICK')
        await expect(dialog.getByRole('heading', { name: t.title })).toBeVisible()
        await expect(dialog.getByText(t.description)).toBeVisible()
        await testInfo.attach(`hr-absence-dialog-sick-${language}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(problems).toEqual([])
      })
    }
  }
})

test.describe('AUT-2593 absence dialog: disabled "Buchen" says why', () => {
  const noRefusal: RefusedCase = { name: 'none', status: 400, code: 'LEAVE_START_IN_PAST', params: {}, startOn: TODAY, endOn: TODAY, text: '' }
  for (const width of [375, 1280]) {
    test(`WHEN the end is before the start THEN "Buchen" is disabled and the reason stands under it (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      await asRole(page, 'ADMIN')
      const problems = watchForErrors(page)
      await page.clock.setFixedTime(new Date(`${TODAY}T08:00:00.000Z`))
      await mockLeavePage(page, noRefusal)
      await new AutoCorePage(page, '').navigate('/hr/leave')
      await page.getByRole('button', { name: '+ Urlaub' }).first().click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('textbox', { name: 'Beginn', exact: true }).fill('10.12.2026')
      await dialog.getByRole('textbox', { name: 'Ende', exact: true }).fill('08.12.2026')
      const submit = dialog.getByRole('button', { name: 'Buchen', exact: true })
      await expect(submit).toBeDisabled()
      const reason = dialog.getByTestId('disabled-reason')
      await expect(reason).toHaveText('Ende liegt vor Beginn.')
      await expect(submit).toHaveAttribute('aria-describedby', (await reason.getAttribute('id'))!)
      await reason.scrollIntoViewIfNeeded()
      await expect(reason).toBeInViewport()
      const button = (await submit.boundingBox())!
      expect((await reason.boundingBox())!.y).toBeGreaterThanOrEqual(button.y + button.height - 1)
      await testInfo.attach(`hr-absence-dialog-disabled-reason-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  }
})
