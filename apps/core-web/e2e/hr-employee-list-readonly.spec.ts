import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEmployeeSideEndpoints, watchForErrors } from './utils/hr-employee-mocks'

/**
 * AUT-1401: the Mitarbeiter list is read-only text (role, language, status, hire date, leave);
 * master data is edited in the detail sheet with one explicit Save.
 */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const employee = {
  id: 'e1',
  name: 'Anna Berger',
  role: 'MECHANIC',
  isActive: true,
  sortOrder: 1,
  userId: null,
  motherLanguageCode: null,
  hiredOn: '2024-03-01',
  annualLeaveMinutes: 12875,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 12875,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

async function mockEmployees(page: Page, calls: string[], patchStatus = 200) {
  let current = { ...employee }
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [current], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
  )
  await mockEmployeeSideEndpoints(page, 'e1')
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(/\/api\/employees\/e1$/, (route) => {
    const request = route.request()
    calls.push(`${request.method()} ${request.postData() ?? ''}`.trim())
    if (patchStatus >= 400) return route.fulfill(json({ message: 'Fehler' }, patchStatus))
    current = { ...current, ...(request.postDataJSON() as object) }
    return route.fulfill(json(current))
  })
}

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Employee list read-only ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('list shows text only; clicking cells changes nothing', async ({ page }, testInfo) => {
      const calls: string[] = []
      const problems = watchForErrors(page)
      await mockEmployees(page, calls)
      // hire date and leave minutes are hidden by default (AUT-1404): show them for this read-only check
      await new AutoCorePage(page, '').navigate('/hr/employees?cols=hiredOn,annualLeaveMinutes')

      await expect(page.getByText('Anna Berger').first()).toBeVisible()
      if (width >= 768) await expect(page.getByText('Mechaniker', { exact: true }).first()).toBeVisible()
      await testInfo.attach(`employee-list-readonly-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      if (width >= 768) {
        const table = page.getByRole('table')
        for (const text of ['Mechaniker', 'Aktiv', '2024-03-01', '12875']) {
          const cell = table.getByRole('cell').filter({ hasText: text }).first()
          await cell.scrollIntoViewIfNeeded()
          await expect(cell).toBeVisible()
          if (text === '12875') {
            await testInfo.attach(`employee-list-leave-text-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
          }
          await cell.click()
          await page.keyboard.press('Escape')
        }
        await expect(table.getByRole('combobox')).toHaveCount(0)
        await expect(table.getByRole('spinbutton')).toHaveCount(0)
        await expect(table.getByRole('switch')).toHaveCount(0)
        await expect(table.locator('input[type="date"]')).toHaveCount(0)
      } else {
        await expect(page.getByRole('combobox', { name: /Rolle|Muttersprache/ })).toHaveCount(0)
      }
      expect(calls).toEqual([])
      expect(problems, 'console/network errors').toEqual([])
    })

    test('detail sheet: change role, nothing saved until Speichern', async ({ page }, testInfo) => {
      const calls: string[] = []
      const problems = watchForErrors(page)
      await mockEmployees(page, calls)
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await page.getByRole('button', { name: 'Anna Berger' }).first().click({ position: { x: 4, y: 4 } })
      await page.locator('#employee-edit-role').click()
      await page.getByRole('option', { name: 'Teiledienst / Lager' }).click()
      expect(calls).toEqual([])
      await testInfo.attach(`employee-detail-role-changed-unsaved-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: 'Speichern', exact: true }).click()
      await expect.poll(() => calls.length).toBe(1)
      expect(calls[0]).toContain('PATCH')
      expect(calls[0]).toContain('"role":"PARTS_CLERK"')
      // THEN state: saved, form clean, header shows the new role
      await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeDisabled()
      await expect(page.getByTestId('employee-detail-sheet').getByText('Teiledienst / Lager', { exact: true }).first()).toBeVisible()
      await testInfo.attach(`employee-detail-role-saved-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console/network errors').toEqual([])
    })

    test('detail sheet: failed save shows an error and keeps the input', async ({ page }, testInfo) => {
      const calls: string[] = []
      const problems = watchForErrors(page)
      await mockEmployees(page, calls, 500)
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await page.getByRole('button', { name: 'Anna Berger' }).first().click({ position: { x: 4, y: 4 } })
      await page.getByRole('spinbutton', { name: 'Reihenfolge im Planer' }).fill('7')
      await page.getByRole('button', { name: 'Speichern', exact: true }).click()

      await expect.poll(() => calls.length).toBe(1)
      await expect(page.getByRole('spinbutton', { name: 'Reihenfolge im Planer' })).toHaveValue('7')
      await expect(page.locator('[data-sonner-toast]').first()).toBeVisible()
      // only the mocked 500 of the failed save is expected
      expect(problems.filter((entry) => !/\/api\/employees\/e1/.test(entry) && !entry.startsWith('console: Failed to load resource'))).toEqual([])
      await testInfo.attach(`employee-detail-save-failed-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
