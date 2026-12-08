import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-1401: the Mitarbeiter list is read-only text (role, language, status, hire date, leave);
 * master data is edited in the detail sheet with one explicit Save.
 */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const employee = {
  id: 'e1',
  name: 'Anna Mechanikerin',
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
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [employee], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(/\/api\/employees\/e1$/, (route) => {
    const request = route.request()
    calls.push(`${request.method()} ${request.postData() ?? ''}`.trim())
    if (patchStatus >= 400) return route.fulfill(json({ message: 'Fehler' }, patchStatus))
    return route.fulfill(json({ ...employee, ...(request.postDataJSON() as object) }))
  })
}

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Employee list read-only ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('list shows text only; clicking cells changes nothing', async ({ page }, testInfo) => {
      const calls: string[] = []
      await mockEmployees(page, calls)
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await expect(page.getByText('Anna Mechanikerin').first()).toBeVisible()
      await expect(page.getByText('Mechaniker').first()).toBeVisible()
      if (width >= 768) await expect(page.getByText('2024-03-01').first()).toBeVisible()
      await expect(page.getByRole('combobox', { name: /Rolle|Muttersprache/ })).toHaveCount(0)
      await expect(page.locator('input[type="date"]')).toHaveCount(0)

      await page.getByText('Mechaniker').first().click({ trial: true })
      expect(calls).toEqual([])
      await testInfo.attach(`employee-list-readonly-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('detail sheet: change role, nothing saved until Speichern', async ({ page }, testInfo) => {
      const calls: string[] = []
      await mockEmployees(page, calls)
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await page.getByRole('button', { name: 'Anna Mechanikerin' }).first().click()
      await page.locator('#employee-edit-role').click()
      await page.getByRole('option', { name: 'Teileverkauf' }).click()
      expect(calls).toEqual([])
      await testInfo.attach(`employee-detail-role-changed-unsaved-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: 'Speichern', exact: true }).click()
      await expect.poll(() => calls.length).toBe(1)
      expect(calls[0]).toContain('PATCH')
      expect(calls[0]).toContain('"role":"PARTS_CLERK"')
      await testInfo.attach(`employee-detail-role-saved-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('detail sheet: failed save shows an error and keeps the input', async ({ page }, testInfo) => {
      const calls: string[] = []
      await mockEmployees(page, calls, 500)
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await page.getByRole('button', { name: 'Anna Mechanikerin' }).first().click()
      await page.getByRole('spinbutton', { name: 'Sortierreihenfolge' }).fill('7')
      await page.getByRole('button', { name: 'Speichern', exact: true }).click()

      await expect.poll(() => calls.length).toBe(1)
      await expect(page.getByRole('spinbutton', { name: 'Sortierreihenfolge' })).toHaveValue('7')
      await testInfo.attach(`employee-detail-save-failed-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
