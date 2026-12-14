import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-2282: with a hire date in the future there is no current work schedule. The detail converts leave days with
 * the earliest future version (462 min/day), not with the 480 min fallback.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '22222222-2222-4222-8222-222222222222'
const AVG_MINUTES = 462
const MINUTES = 25 * AVG_MINUTES
const baseEmployee = {
  id: EMPLOYEE_ID,
  name: 'Test Eintritt',
  role: 'MECHANIC',
  sortOrder: 0,
  isActive: true,
  hiredOn: '2027-01-04',
  annualLeaveMinutes: MINUTES,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: MINUTES,
  averageWorkdayMinutes: AVG_MINUTES,
}
const OLD_MINUTES = 24 * AVG_MINUTES
const workday = (weekday: number, isWorking: boolean) => ({
  weekday,
  isWorking,
  startTime: isWorking ? '08:00' : null,
  endTime: isWorking ? '15:42' : null,
  breakMinutes: 0,
})
const futureSchedule = {
  current: null,
  history: [
    {
      id: 'sched-1',
      effectiveFrom: '2027-01-04',
      siteId: null,
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => workday(weekday, weekday <= 5)),
      createdAt: '2026-12-09T00:00:00.000Z',
      updatedAt: '2026-12-09T00:00:00.000Z',
    },
  ],
}

async function runScenario(page: Page, testInfo: TestInfo, width: number, mode: 'show' | 'save') {
  const employee = mode === 'save' ? { ...baseEmployee, annualLeaveMinutes: OLD_MINUTES, remainingLeaveMinutes: OLD_MINUTES } : baseEmployee
  await page.setViewportSize({ width, height: 812 })
  const problems: string[] = []
  let patched: Record<string, unknown> | null = null
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [employee], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}$`), async (route) => {
    if (route.request().method() === 'PATCH') patched = route.request().postDataJSON() as Record<string, unknown>
    await route.fulfill(json(employee))
  })
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(futureSchedule)))
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}/inspection-evidence`), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } })),
  )
  await new AutoCorePage(page, '').navigate('/hr/employees')

  const leaveCell = page.getByRole('cell', { name: /^\d+ Tage$/ }).last()
  await (width < 768 ? page.locator('[data-row-primary="true"]').first() : leaveCell).click({ position: { x: 6, y: 6 } })
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Urlaub', exact: true }).click()

  const shownDays = mode === 'save' ? '24 Tage' : '25 Tage'
  await expect(sheet.getByText(shownDays, { exact: true }).first()).toBeVisible()
  await expect(sheet.getByText(/462 Min\.\/Tag/).first()).toBeVisible()
  await expect(sheet.getByText(/480 Min\.\/Tag/)).toHaveCount(0)

  if (mode === 'save') {
    await sheet.getByLabel('Urlaubsanspruch (Tage)').fill('25')
    await sheet.getByRole('button', { name: 'Urlaub speichern' }).click()
    await expect.poll(() => patched).not.toBeNull()
    expect(patched).toMatchObject({ annualLeaveMinutes: MINUTES })
  }
  await testInfo.attach(`hr-employee-leave-future-hire-${mode}-de-${width}`, {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  expect(problems).toEqual([])
}

for (const width of [1280, 375]) {
  test(`AUT-2282: WHEN the hire date is in the future THEN the detail shows 25 Tage at 462 Min./Tag (${width}px)`, async ({ page }, testInfo) => {
    await runScenario(page, testInfo, width, 'show')
  })
  test(`AUT-2282: WHEN the allowance is changed to 25 Tage with a future hire date THEN 25 x 462 Min. are saved (${width}px)`, async ({ page }, testInfo) => {
    await runScenario(page, testInfo, width, 'save')
  })
}