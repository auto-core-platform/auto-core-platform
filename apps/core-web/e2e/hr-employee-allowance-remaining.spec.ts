import { test, expect, type Locator } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import {
  AVG_MINUTES, EMPLOYEE_ID, employee, FUTURE_AVG_MINUTES, FUTURE_OLD_DAYS, futureHireEmployee, futureSchedule, OLD_DAYS, schedule,
} from './utils/leave-allowance-fixtures'

/**
 * AUT-1394: after "Urlaub speichern" the detail shows allowance and remaining leave from the refetched server
 * data, not from a local copy.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const CARRYOVER_DAYS = 1
const cases = [
  {
    key: 'allowance',
    title: 'the allowance is saved',
    save: async (sheet: Locator) => {
      await sheet.getByLabel('Urlaubsanspruch (Tage)').fill('25')
      await sheet.getByRole('button', { name: 'Urlaub speichern' }).click()
    },
    expectedAllowance: 25,
    expectedRemaining: 25,
    oldDays: OLD_DAYS,
    avgMinutes: AVG_MINUTES,
    futureHire: false,
  },
  {
    key: 'allowance-future-hire',
    title: 'the allowance is saved for a hire date in the future',
    save: async (sheet: Locator) => {
      await sheet.getByLabel('Urlaubsanspruch (Tage)').fill('25')
      await sheet.getByRole('button', { name: 'Urlaub speichern' }).click()
    },
    expectedAllowance: 25,
    expectedRemaining: 25,
    oldDays: FUTURE_OLD_DAYS,
    avgMinutes: FUTURE_AVG_MINUTES,
    futureHire: true,
  },
  {
    key: 'carryover',
    title: 'the carryover is saved',
    save: async (sheet: Locator) => {
      await sheet.getByLabel('Übertrag dieses Jahr', { exact: true }).fill(String(CARRYOVER_DAYS))
      await sheet.getByRole('button', { name: 'Urlaub speichern' }).click()
    },
    expectedAllowance: OLD_DAYS,
    expectedRemaining: OLD_DAYS + CARRYOVER_DAYS,
    oldDays: OLD_DAYS,
    avgMinutes: AVG_MINUTES,
    futureHire: false,
  },
]

for (const width of [1280, 375]) {
  for (const scenario of cases) {
    test(`AUT-1394: WHEN ${scenario.title} THEN the detail shows allowance and remaining leave from the API (${width}px)`, async ({ page }, testInfo) => {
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
      const startEmployee = scenario.futureHire ? futureHireEmployee : employee
      const startMinutes = scenario.oldDays * scenario.avgMinutes
      const newMinutes = 25 * scenario.avgMinutes
      let patchedMinutes: number | null = null
      let current: Record<string, unknown> = startEmployee
      await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
        route.fulfill(json({ data: [current], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
      )
      await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}$`), async (route) => {
        if (route.request().method() === 'PATCH') {
          const body = route.request().postDataJSON() as { annualLeaveMinutes: number }
          patchedMinutes = body.annualLeaveMinutes
          current = { ...current, annualLeaveMinutes: patchedMinutes, remainingLeaveMinutes: patchedMinutes }
        }
        await route.fulfill(json(current))
      })
      await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/leave-balance`), async (route) => {
        const data = route.request().postDataJSON() as { year: number; carryoverMinutes: number }
        current = {
          ...current,
          carryoverMinutes: data.carryoverMinutes,
          remainingLeaveMinutes: startMinutes + data.carryoverMinutes,
        }
        await route.fulfill(
          json({
            id: 'balance-1',
            employeeId: EMPLOYEE_ID,
            year: data.year,
            allowanceMinutes: startMinutes,
            carryoverMinutes: data.carryoverMinutes,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          }),
        )
      })
      await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(scenario.futureHire ? futureSchedule : schedule)))
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
      }
      await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}/inspection-evidence`), (route) =>
        route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } })),
      )
      const scheduleLoaded = page.waitForResponse(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`))
      await new AutoCorePage(page, '').navigate('/hr/employees')

      const leaveCell = page.getByRole('cell', { name: /^\d+ Tage$/ }).last()
      if (scenario.key === 'allowance') {
        if (width >= 768) await leaveCell.scrollIntoViewIfNeeded()
        await testInfo.attach(`hr-employee-leave-days-table-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      }
      await (width < 768 ? page.locator('[data-row-primary="true"]').first() : leaveCell).click({ position: { x: 6, y: 6 } })
      const sheet = page.getByRole('dialog')
      await sheet.getByRole('button', { name: 'Urlaub', exact: true }).click()
      await scheduleLoaded
      await expect(sheet.getByText(`${scenario.avgMinutes} Min./Tag`).first()).toBeVisible()
      await expect(sheet.getByText('480 Min./Tag')).toHaveCount(0)
      await scenario.save(sheet)
      if (scenario.key !== 'carryover') await expect.poll(() => patchedMinutes).toBe(newMinutes)

      const allowance = sheet.getByText('Urlaubsanspruch', { exact: true }).locator('xpath=..')
      const remaining = sheet.getByText('Resturlaub', { exact: true }).locator('xpath=..')
      await expect(remaining).toContainText(`${scenario.expectedRemaining} Tage`)
      await expect(allowance).toContainText(`${scenario.expectedAllowance} Tage`)
      await expect(remaining).not.toContainText(`${scenario.oldDays} Tage`)
      await (scenario.key === 'carryover' ? sheet.getByLabel('Übertrag dieses Jahr', { exact: true }) : remaining).scrollIntoViewIfNeeded()
      await expect(sheet.getByText(`${scenario.avgMinutes} Min./Tag`).first()).toBeInViewport()
      await testInfo.attach(`hr-employee-${scenario.key}-saved-remaining-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })
  }
}
