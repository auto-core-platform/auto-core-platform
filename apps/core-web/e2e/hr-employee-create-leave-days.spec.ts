import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-1393: the create dialog has a single leave field (days). The client sends days and the server converts them
 * with the newly created work schedule, so no minute value is computed client-side.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '22222222-2222-4222-8222-222222222222'
const AVG_MINUTES = 515
const created = {
  id: EMPLOYEE_ID,
  name: 'Test Tage',
  role: 'MECHANIC',
  sortOrder: 0,
  isActive: true,
  hiredOn: null,
  annualLeaveMinutes: 25 * AVG_MINUTES,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 25 * AVG_MINUTES,
}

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

for (const width of [1280, 375]) {
  test(`AUT-1393: WHEN 25 days are entered THEN only days are sent and the detail shows about 25 days (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const problems: string[] = []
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
    let postedBody: Record<string, unknown> | null = null
    let employees: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), async (route) => {
      if (route.request().method() === 'POST') {
        postedBody = route.request().postDataJSON() as Record<string, unknown>
        employees = [created]
        await route.fulfill({ ...json(created), status: 201 })
        return
      }
      await route.fulfill(json({ data: employees, meta: { total: employees.length, page: 1, limit: 100, totalPages: 1 } }))
    })
    await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(schedule)))
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
    }
    await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}/inspection-evidence`), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } })),
    )
    await new AutoCorePage(page, '').navigate('/hr/employees')

    await page.getByRole('button', { name: '+ Mitarbeiter' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name', { exact: true }).fill('Test Tage')
    await dialog.getByLabel('Urlaub (Tage)').fill('25')
    await expect(dialog.getByLabel('Urlaub (Min.)')).toHaveCount(0)
    await testInfo.attach(`hr-employee-create-leave-days-dialog-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: 'Anlegen' }).click()
    await expect.poll(() => postedBody).not.toBeNull()
    expect(postedBody).toMatchObject({ name: 'Test Tage', annualLeaveDays: 25 })
    expect(postedBody).not.toHaveProperty('annualLeaveMinutes')

    await (width < 768
      ? page.locator('[data-row-primary="true"]').first()
      : page.getByRole('cell', { name: /^\d+ Min\.$/ })
    ).click({ position: { x: 6, y: 6 } })
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('button', { name: 'Urlaub', exact: true }).click()
    await expect(sheet.getByText(/≈ 25 Tage/).first()).toBeVisible()
    await testInfo.attach(`hr-employee-create-leave-days-detail-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })
}
