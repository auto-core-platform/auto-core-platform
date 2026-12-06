import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-1397: Mitarbeiter context menu — "Deaktivieren" (with undo) for active employees,
 * "Endgültig löschen" only for inactive ones and only after a confirmation naming the employee.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const employee = (id: string, name: string, isActive: boolean) => ({
  id,
  name,
  role: 'MECHANIC',
  isActive,
  sortOrder: 0,
  motherLanguageCode: null,
  hiredOn: null,
  annualLeaveMinutes: 0,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

async function mockEmployees(page: Page, calls: string[], failDelete = false) {
  const rows = [employee('e1', 'Anna Aktiv', true), employee('e2', 'Ivo Inaktiv', false)]
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: rows, meta: { total: 2, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(/\/api\/employees\/e[12]$/, async (route) => {
    const request = route.request()
    calls.push(`${request.method()} ${new URL(request.url()).pathname} ${request.postData() ?? ''}`.trim())
    if (request.method() === 'DELETE' && failDelete) {
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ message: 'Conflict' }) })
    }
    if (request.method() === 'DELETE') return route.fulfill(json({ id: 'e2', deleted: true }))
    return route.fulfill(json(rows[0]))
  })
}

// The name cell is a button that opens the details sheet, and the table ignores right-clicks on buttons.
// Desktop: right-click a plain cell (context menu items are buttons). Phone list: use the row actions menu.
async function openRowMenu(page: Page, name: string) {
  const row = page.getByRole('row').filter({ hasText: name })
  if (await row.count()) {
    await row.getByRole('cell').last().click({ button: 'right' })
    return
  }
  await page.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: /Zeilenaktionen/ }).click()
}

const menuItem = (page: Page, name: string) =>
  page.getByRole('menuitem', { name, exact: true }).or(page.getByRole('button', { name, exact: true }))

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Employee delete flow ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('active employee: menu offers Deaktivieren (no Löschen) and toast has Rückgängig', async ({ page }, testInfo) => {
      const calls: string[] = []
      await mockEmployees(page, calls)
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await openRowMenu(page, 'Anna Aktiv')
      await expect(menuItem(page, 'Löschen')).toHaveCount(0)
      await menuItem(page, 'Deaktivieren').click()

      await expect(page.getByText('Mitarbeiter deaktiviert')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Rückgängig' })).toBeVisible()
      expect(calls[0]).toContain('PATCH /api/employees/e1')
      expect(calls[0]).toContain('"isActive":false')
      await testInfo.attach(`employee-deactivated-undo-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: 'Rückgängig' }).click()
      await expect.poll(() => calls.some((c) => c.includes('"isActive":true'))).toBe(true)
    })

    test('inactive employee: Endgültig löschen needs confirmation naming the employee', async ({ page }, testInfo) => {
      const calls: string[] = []
      await mockEmployees(page, calls)
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await openRowMenu(page, 'Ivo Inaktiv')
      await menuItem(page, 'Endgültig löschen').click()

      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toContainText('Ivo Inaktiv')
      expect(calls.filter((c) => c.startsWith('DELETE'))).toHaveLength(0)
      await testInfo.attach(`employee-delete-confirm-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: 'Abbrechen' }).click()
      expect(calls.filter((c) => c.startsWith('DELETE'))).toHaveLength(0)

      await openRowMenu(page, 'Ivo Inaktiv')
      await menuItem(page, 'Endgültig löschen').click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Endgültig löschen' }).click()
      await expect(page.getByText('Mitarbeiter gelöscht')).toBeVisible()
      expect(calls.filter((c) => c.startsWith('DELETE'))).toEqual(['DELETE /api/employees/e2'])
      await testInfo.attach(`employee-deleted-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('inactive employee: failed delete shows an error toast', async ({ page }, testInfo) => {
      const calls: string[] = []
      await mockEmployees(page, calls, true)
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await openRowMenu(page, 'Ivo Inaktiv')
      await menuItem(page, 'Endgültig löschen').click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Endgültig löschen' }).click()
      // A 409 without a domain code shows the generic HTTP 409 copy (getErrorMessage), not the raw server message.
      await expect(page.getByText('Die Anfrage steht im Konflikt mit dem aktuellen Stand.').first()).toBeVisible()
      await testInfo.attach(`employee-delete-failed-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
