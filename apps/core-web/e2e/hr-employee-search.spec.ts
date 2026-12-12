import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEmployeeSideEndpoints, watchForErrors } from './utils/hr-employee-mocks'

/** AUT-1411: employee search matches name words in any order, role and account e-mail only. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const base = {
  isActive: true,
  userId: null,
  motherLanguageCode: null,
  hiredOn: '2024-03-01',
  annualLeaveMinutes: 11111,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 11111,
  averageWorkdayMinutes: 480,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}
const employees = [
  { ...base, id: 'e1', name: 'Lukas Hofer', role: 'MECHANIC', sortOrder: 1 },
  { ...base, id: 'e2', name: 'Anna Berger', role: 'SALES', sortOrder: 2 },
]

async function mockEmployees(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: employees, meta: { total: 2, page: 1, limit: 100, totalPages: 1 } })),
  )
  await mockEmployeeSideEndpoints(page, 'e1')
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  )
}

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Employee search ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('"Hofer Lukas" finds Lukas Hofer', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockEmployees(page)
      await new AutoCorePage(page, '').navigate('/hr/employees?search=Hofer%20Lukas')

      await expect(page.getByRole('button', { name: 'Lukas Hofer' }).first()).toBeVisible()
      await expect(page.getByText('Anna Berger')).toHaveCount(0)
      await testInfo.attach(`employee-search-word-order-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })

    test('"1" finds nobody via minutes or sort order', async ({ page }, testInfo) => {
      await mockEmployees(page)
      await new AutoCorePage(page, '').navigate('/hr/employees?search=1')

      await expect(page.getByText('Lukas Hofer')).toHaveCount(0)
      await expect(page.getByText('Anna Berger')).toHaveCount(0)
      await testInfo.attach(`employee-search-digit-empty-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
