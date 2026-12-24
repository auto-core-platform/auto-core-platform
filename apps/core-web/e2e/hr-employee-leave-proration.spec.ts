import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { AVG_MINUTES, EMPLOYEE_ID, employee, futureHireEmployee, futureSchedule, schedule } from './utils/leave-allowance-fixtures'

/**
 * AUT-2285: WHEN the hire date lies in the balance year THEN the leave detail explains the pro rata allowance;
 * WHEN it lies in a later year THEN it says when the entitlement starts.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const ANNUAL_MINUTES = 25 * AVG_MINUTES
const PRORATED_MINUTES = Math.round((ANNUAL_MINUTES * 4) / 12)

const cases = [
  {
    key: 'partial',
    employee: {
      ...employee,
      hiredOn: '2026-09-01',
      leaveEntitlementMonths: 4,
      annualLeaveMinutes: ANNUAL_MINUTES,
      entitledLeaveMinutes: PRORATED_MINUTES,
      remainingLeaveMinutes: PRORATED_MINUTES,
    },
    schedule,
    text: /Anteilig 2026: 4 von 12 Monaten \(ab 01\.09\.2026\) = 8,\d Tage/,
  },
  {
    key: 'future',
    employee: { ...futureHireEmployee, entitledLeaveMinutes: 0, remainingLeaveMinutes: 0 },
    schedule: futureSchedule,
    text: /Anspruch beginnt am 04\.01\.2027/,
  },
]

async function mockDetail(page: Page, current: Record<string, unknown>, workSchedule: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [current], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(workSchedule)))
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}/inspection-evidence`), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } })),
  )
}

for (const width of [1280, 375]) {
  for (const scenario of cases) {
    test(`AUT-2285: WHEN hire is ${scenario.key} THEN the leave detail explains the allowance (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const problems: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console: ${message.text()}`)
      })
      page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
      page.on('response', (response) => {
        if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
      })
      await mockDetail(page, scenario.employee, scenario.schedule)
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await (width < 768 ? page.locator('[data-row-primary="true"]').first() : page.getByRole('cell', { name: /Tage$/ }).last()).click({ position: { x: 6, y: 6 } })
      const sheet = page.getByRole('dialog')
      await sheet.getByRole('button', { name: 'Urlaub', exact: true }).click()
      const note = sheet.getByTestId('employee-leave-proration')
      await expect(note).toHaveText(scenario.text)
      await note.scrollIntoViewIfNeeded()
      await testInfo.attach(`hr-employee-leave-proration-${scenario.key}-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })
  }
}
