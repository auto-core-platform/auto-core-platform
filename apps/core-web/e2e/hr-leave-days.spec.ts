import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-1395: leave is shown and entered in days (one decimal) on /hr/employees and /hr/leave; minutes stay the
 * storage format, so the API only ever sees minutes (days x average workday) and the exact minutes sit in a tooltip.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '22222222-2222-4222-8222-222222222222'
const AVG_MINUTES = 480
const ANNUAL_MINUTES = 25 * AVG_MINUTES
const REMAINING_MINUTES = 9960 // 20,75 days: shown as 20,8
const CARRYOVER_MINUTES = 3 * AVG_MINUTES

const employee = {
  id: EMPLOYEE_ID,
  name: 'Max Mechaniker',
  role: 'MECHANIC',
  sortOrder: 0,
  isActive: true,
  hiredOn: '2020-01-01',
  annualLeaveMinutes: ANNUAL_MINUTES,
  carryoverMinutes: CARRYOVER_MINUTES,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: REMAINING_MINUTES,
  averageWorkdayMinutes: AVG_MINUTES,
}
const workday = (weekday: number) => ({
  weekday,
  isWorking: weekday <= 5,
  startTime: weekday <= 5 ? '08:00' : null,
  endTime: weekday <= 5 ? '16:00' : null,
  breakMinutes: 0,
})
const schedule = {
  current: {
    id: 'sched-1',
    effectiveFrom: '2026-01-01',
    siteId: null,
    days: [1, 2, 3, 4, 5, 6, 7].map(workday),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  history: [],
}

/** Waits until a toast stopped animating, so a screenshot shows it fully and sharp. */
async function settledToast(page: Page, text: string) {
  const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: text })
  await expect(toast).toBeVisible()
  let previous = ''
  await expect
    .poll(async () => {
      const box = JSON.stringify(await toast.boundingBox())
      const stable = box === previous
      previous = box
      return stable
    })
    .toBe(true)
}

function trackProblems(page: Page): string[] {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
  })
  return problems
}

type Calls = { employeePatches: unknown[]; balancePatches: unknown[] }

async function mockEmployees(page: Page, initial: unknown[]): Promise<Calls> {
  const calls: Calls = { employeePatches: [], balancePatches: [] }
  let employees = initial
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: employees, meta: { total: employees.length, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}$`), async (route) => {
    const patch = route.request().postDataJSON() as Record<string, number>
    calls.employeePatches.push(patch)
    // The list refetches the saved employee, as the real API does.
    const saved = { ...employee, ...patch, remainingLeaveMinutes: employee.remainingLeaveMinutes + (patch.annualLeaveMinutes ?? employee.annualLeaveMinutes) - employee.annualLeaveMinutes }
    employees = [saved]
    await route.fulfill(json(saved))
  })
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/leave-balance`), async (route) => {
    const body = route.request().postDataJSON() as { year: number; carryoverMinutes: number }
    calls.balancePatches.push(body)
    await route.fulfill(json({ year: body.year, allowanceMinutes: ANNUAL_MINUTES, carryoverMinutes: body.carryoverMinutes }))
  })
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(schedule)))
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}/inspection-evidence`), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } })),
  )
  return calls
}

for (const width of [1280]) {
  test(`AUT-1395: WHEN the employee list opens THEN allowance and remaining show days, not minutes (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const problems = trackProblems(page)
    await mockEmployees(page, [employee])
    await new AutoCorePage(page, '').navigate('/hr/employees?cols=annualLeaveMinutes')

    await expect(page.getByRole('cell', { name: '25 Tage' })).toBeVisible()
    await expect(page.getByText('20,8 Tage')).toHaveAttribute('title', '9960 Min.')
    await expect(page.getByText('Urlaub (Min.)')).toHaveCount(0)
    await expect(page.getByText(/\b9960\b|\b12000\b/)).toHaveCount(0)
    await page.getByText('20,8 Tage').scrollIntoViewIfNeeded()
    await testInfo.attach(`hr-employees-leave-days-table-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
}

test('AUT-1395: WHEN the table is exported as CSV THEN allowance and remaining are days', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  const problems = trackProblems(page)
  await mockEmployees(page, [employee])
  await new AutoCorePage(page, '').navigate('/hr/employees?cols=annualLeaveMinutes')
  await expect(page.getByText('20,8 Tage')).toBeVisible()

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'CSV exportieren' }).click()
  const csv = readFileSync((await (await downloadPromise).path())!, 'utf8').replace(/^\uFEFF/, '')

  expect(csv).toContain('Urlaub (Tage)')
  expect(csv).toContain('Rest (Tage)')
  expect(csv).toContain('25')
  expect(csv).toContain('20,8 Tage')
  expect(csv).not.toMatch(/\bMin\./)
  await page.getByText('20,8 Tage').scrollIntoViewIfNeeded()
  // The downloaded file as an image: the evidence is the file content, not the page behind the download.
  const csvPage = await page.context().newPage()
  await csvPage.setViewportSize({ width: 1280, height: 400 })
  await csvPage.setContent(
    `<pre style="font:16px monospace;padding:24px;white-space:pre-wrap">${csv.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`,
  )
  await testInfo.attach('hr-employees-leave-days-csv-de-1280', { body: await csvPage.screenshot(), contentType: 'image/png' })
  await csvPage.close()
  expect(problems).toEqual([])
})

test('AUT-1395: WHEN the allowance is edited in days THEN the API receives minutes', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  const problems = trackProblems(page)
  const calls = await mockEmployees(page, [employee])
  await new AutoCorePage(page, '').navigate('/hr/employees')
  await page.getByRole('button', { name: 'Max Mechaniker' }).click()

  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Urlaub', exact: true }).click()
  const input = sheet.getByLabel('Urlaubsanspruch (Tage)')
  await input.fill('30')
  await sheet.getByRole('button', { name: 'Urlaub speichern' }).click()

  await expect.poll(() => calls.employeePatches).toEqual([{ annualLeaveMinutes: 30 * AVG_MINUTES }])
  await settledToast(page, 'Urlaubsanspruch aktualisiert')
  await sheet.getByText('Urlaubsanspruch', { exact: true }).scrollIntoViewIfNeeded()
  await testInfo.attach('hr-employees-allowance-days-saved-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(problems).toEqual([])
})

for (const width of [1280, 375]) {
  test(`AUT-1395: WHEN the carryover is entered in days THEN the API receives minutes (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const problems = trackProblems(page)
    const calls = await mockEmployees(page, [employee])
    await new AutoCorePage(page, '').navigate('/hr/employees')
    await (width < 768
      ? page.locator('[data-row-primary="true"]').first().click({ position: { x: 6, y: 6 } })
      : page.getByRole('button', { name: 'Max Mechaniker' }).click())

    const sheet = page.getByRole('dialog')
    await sheet.getByRole('button', { name: 'Urlaub', exact: true }).click()
    const carryover = sheet.getByLabel('Übertrag dieses Jahr', { exact: true })
    await expect(carryover).toHaveValue('3')
    await expect(sheet.getByText('Übertrag dieses Jahr (Tage)')).toBeVisible()
    await expect(sheet.getByText('25 Tage').first()).toBeVisible()

    // The untouched, rounded value is not a change: Save stays disabled and the exact minutes are not rewritten.
    await expect(sheet.getByRole('button', { name: 'Urlaub speichern' })).toBeDisabled()
    expect(calls.balancePatches).toEqual([])

    await carryover.fill('4.5')
    await sheet.getByRole('button', { name: 'Urlaub speichern' }).click()
    await expect.poll(() => calls.balancePatches).toEqual([{ year: 2026, carryoverMinutes: 4.5 * AVG_MINUTES }])
    await carryover.scrollIntoViewIfNeeded()
    await testInfo.attach(`hr-employees-carryover-days-saved-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
}

test('AUT-1395: WHEN a negative carryover is entered THEN an error shows and nothing is sent', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const problems = trackProblems(page)
  const calls = await mockEmployees(page, [employee])
  await new AutoCorePage(page, '').navigate('/hr/employees')
  await page.getByRole('button', { name: 'Max Mechaniker' }).click()

  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Urlaub', exact: true }).click()
  await sheet.getByLabel('Übertrag dieses Jahr', { exact: true }).fill('-2')
  await sheet.getByRole('button', { name: 'Urlaub speichern' }).click()

  await settledToast(page, 'Übertrag muss eine nicht negative Zahl (Tage) sein')
  expect(calls.balancePatches).toEqual([])
  expect(problems).toEqual([])
  await testInfo.attach('hr-employees-carryover-negative-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1395: WHEN there are no employees THEN the empty state shows without leave columns of minutes', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  const problems = trackProblems(page)
  await mockEmployees(page, [])
  await new AutoCorePage(page, '').navigate('/hr/employees?cols=annualLeaveMinutes')

  await page.getByText('Urlaub (Tage)').scrollIntoViewIfNeeded()
  await expect(page.getByText('Urlaub (Tage)')).toBeVisible()
  await expect(page.getByText('Urlaub (Min.)')).toHaveCount(0)
  await testInfo.attach('hr-employees-leave-days-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(problems).toEqual([])
})

const BOOKING_ID = '33333333-3333-4333-8333-333333333333'

async function mockLeavePage(page: Page, bookings: unknown[], scheduleStatus = 200) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(
      json({
        employee: { id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: ANNUAL_MINUTES },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: REMAINING_MINUTES,
        averageWorkdayMinutes: AVG_MINUTES,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
    route.fulfill(json({ year: 2026, allowanceMinutes: ANNUAL_MINUTES, carryoverMinutes: 0, remainingMinutes: REMAINING_MINUTES, bookings })),
  )
  await page.route(new RegExp('/api/hr/employees/[^/]+/work-schedule'), (route) =>
    scheduleStatus === 200
      ? route.fulfill(json(schedule))
      : route.fulfill({ status: scheduleStatus, contentType: 'application/json', body: JSON.stringify({ statusCode: scheduleStatus, message: 'Forbidden' }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [employee], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
  )
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
}

const ownBooking = {
  id: BOOKING_ID,
  employeeId: EMPLOYEE_ID,
  startOn: '2026-03-02',
  endOn: '2026-03-10',
  status: 'BOOKED',
  minutesCharged: 9 * AVG_MINUTES,
  note: 'Skiurlaub',
  employee: { id: EMPLOYEE_ID, name: 'Max Mechaniker' },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

for (const width of [1280, 375]) {
  test(`AUT-1395: WHEN my leave opens THEN the charged column and booking detail show days (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const problems = trackProblems(page)
    await mockLeavePage(page, [ownBooking])
    await new AutoCorePage(page, '').navigate('/hr/leave?month=2026-03')

    // The phone list shows the primary columns only; the charged days are in the booking detail there.
    if (width >= 768) {
      await expect(page.getByText('Verrechnet (Tage)').first()).toBeVisible()
      await expect(page.getByText('9 Tage', { exact: true }).first()).toHaveAttribute('title', '4320 Min.')
      await expect(page.getByText('Verrechnet (Min.)')).toHaveCount(0)
    }
    await testInfo.attach(`hr-leave-charged-days-table-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await (width < 768
      ? page.locator('[data-row-primary="true"]').first().click({ position: { x: 6, y: 6 } })
      : page.getByText('Skiurlaub').first().click())
    const detail = page.getByTestId('leave-booking-details')
    await expect(detail.getByText('Verrechnet (Tage)')).toBeVisible()
    await expect(detail.getByText('9 Tage')).toHaveAttribute('title', '4320 Min.')
    await testInfo.attach(`hr-leave-charged-days-detail-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
}

test('AUT-1395: WHEN I have no bookings THEN my leave shows the empty state', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  const problems = trackProblems(page)
  await mockLeavePage(page, [])
  await new AutoCorePage(page, '').navigate('/hr/leave?month=2026-03')

  await expect(page.getByText('Verrechnet (Tage)').first()).toBeVisible()
  await expect(page.getByText('Skiurlaub')).toHaveCount(0)
  await testInfo.attach('hr-leave-charged-days-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(problems).toEqual([])
})

test('AUT-1395: WHEN the role cannot read work schedules THEN days still show (workday comes from /hr/me)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  await mockLeavePage(page, [ownBooking], 403)
  await new AutoCorePage(page, '').navigate('/hr/leave?month=2026-03')

  await expect(page.getByText('9 Tage', { exact: true }).first()).toHaveAttribute('title', '4320 Min.')
  await page.getByText('Skiurlaub').first().click()
  await expect(page.getByTestId('leave-booking-details').getByText('9 Tage')).toBeVisible()
  await expect(page.getByTestId('leave-booking-details')).not.toContainText('4320 Min.')
  await testInfo.attach('hr-leave-charged-days-no-schedule-access-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
