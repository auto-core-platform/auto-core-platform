import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { isTableRow } from './utils/list-row'

/**
 * AUT-1390: employee table follows employee.read/create/update/delete, the route closes without employee.read.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const employee = (id: string, name: string, isActive: boolean) => ({
  id, name, role: 'MECHANIC', isActive, sortOrder: 3, userId: null, motherLanguageCode: null, hiredOn: '2024-03-01',
  annualLeaveMinutes: 0, carryoverMinutes: 0, leaveBalanceYear: 2026, remainingLeaveMinutes: 0,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
})

async function openAs(page: Page, role: 'ADMIN' | 'SALES' | 'DEMO' | 'ACCOUNTING', path: string) {
  const errors = { consoleErrors: [] as string[], employeeRequests: 0 }
  // No backend runs here: unmocked endpoints answer 502, so only page errors and failed employee calls count.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('status of 502')) errors.consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => errors.consoleErrors.push(error.message))
  page.on('response', (response) => {
    if (response.url().includes('/api/employees') && response.status() >= 400) {
      errors.consoleErrors.push(`${response.status()} ${response.url()}`)
    }
  })
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill(json({
      userId: 'user-1', email: 'u@example.com', tenantId: 'tenant-1', activeRole: role, activeSiteId: 'site-1',
      defaultLocale: 'de', preferredLocale: null, customFieldsEnabled: false,
      memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
    })),
  )
  await ensureDefaultScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) => {
    errors.employeeRequests += 1
    return route.fulfill(json({
      data: [employee('e1', 'Anna Aktiv', true), employee('e2', 'Ivo Inaktiv', false)],
      meta: { total: 2, page: 1, limit: 100, totalPages: 1 },
    }))
  })
  await page.goto(path)
  return errors
}

// Desktop: right-click a plain cell; phone list: the row actions dropdown.
async function openRowMenu(page: Page, name: string) {
  const row = page.getByRole('row').filter({ hasText: name })
  if (await isTableRow(page, name)) {
    await row.getByRole('cell').last().click({ button: 'right' })
    return
  }
  await page.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: /Zeilenaktionen/ }).click()
}

const menuItem = (page: Page, name: string) =>
  page.getByRole('menuitem', { name, exact: true }).or(page.getByRole('button', { name, exact: true }))

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Employee permissions ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('ACCOUNTING without employee.read gets no-access and no employee request', async ({ page }, testInfo) => {
      const errors = await openAs(page, 'ACCOUNTING', '/hr/employees')
      await expect(page.getByRole('status')).toBeVisible()
      await expect(page.getByTestId('employee-table')).toHaveCount(0)
      expect(errors.employeeRequests).toBe(0)
      expect(errors.consoleErrors).toEqual([])
      await testInfo.attach(`hr-employees-accounting-no-access-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('DEMO (read only) sees plain text and no create or rename', async ({ page }, testInfo) => {
      const errors = await openAs(page, 'DEMO', '/hr/employees')
      await expect(page.getByText('Anna Aktiv').first()).toBeVisible()
      await expect(page.getByRole('button', { name: '+ Mitarbeiter' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Umbenennen' })).toHaveCount(0)
      expect(errors.consoleErrors).toEqual([])
      await testInfo.attach(`hr-employees-readonly-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('DEMO has no delete item for an inactive employee', async ({ page }, testInfo) => {
      const errors = await openAs(page, 'DEMO', '/hr/employees?filter_status=all')
      await expect(page.getByText('Ivo Inaktiv').first()).toBeVisible()
      await openRowMenu(page, 'Ivo Inaktiv')
      await expect(menuItem(page, 'Details')).toBeVisible()
      await expect(menuItem(page, 'Endgültig löschen')).toHaveCount(0)
      expect(errors.consoleErrors).toEqual([])
      await testInfo.attach(`hr-employees-delete-hidden-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('SALES (employee.delete) sees the delete item for an inactive employee', async ({ page }, testInfo) => {
      const errors = await openAs(page, 'SALES', '/hr/employees?filter_status=all')
      await expect(page.getByText('Ivo Inaktiv').first()).toBeVisible()
      await openRowMenu(page, 'Ivo Inaktiv')
      await expect(menuItem(page, 'Endgültig löschen')).toBeVisible()
      expect(errors.consoleErrors).toEqual([])
      await testInfo.attach(`hr-employees-delete-shown-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('settings: SALES links to the HR employees page instead of a second table', async ({ page }, testInfo) => {
      const errors = await openAs(page, 'SALES', '/settings/employees')
      const link = page.getByRole('link', { name: 'Zu Personal' })
      await expect(link).toHaveAttribute('href', '/hr/employees')
      await expect(page.getByTestId('employee-table')).toHaveCount(0)
      await expect(page.getByRole('button', { name: '+ Mitarbeiter' })).toHaveCount(0)
      await testInfo.attach(`settings-employees-link-shown-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      await link.click()
      await expect(page).toHaveURL(/\/hr\/employees$/)
      await expect(page.getByTestId('employee-table')).toBeVisible()
      expect(errors.consoleErrors).toEqual([])
    })

    test('settings: ACCOUNTING without employee.read is sent to the overview with a no-access hint (AUT-2275)', async ({ page }, testInfo) => {
      const errors = await openAs(page, 'ACCOUNTING', '/settings/employees')
      await expect(page).toHaveURL(/\/settings\/?$/)
      await expect(page.getByText(DE_SETTINGS.page.sectionRestricted).first()).toBeVisible()
      await expect(page.getByTestId('employee-settings-link')).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Zu Personal' })).toHaveCount(0)
      expect(errors.employeeRequests).toBe(0)
      await testInfo.attach(`settings-employees-no-access-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors.consoleErrors).toEqual([])
    })

    test('SALES (employee.update) changes name and role in the detail and saves, hire date and leave stay read-only', async ({ page }, testInfo) => {
      const errors = await openAs(page, 'SALES', '/hr/employees')
      const patches: unknown[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/employees/e1'), (route) => {
        if (route.request().method() !== 'PATCH') return route.fallback()
        patches.push(route.request().postDataJSON())
        return route.fulfill(json({ ...employee('e1', 'Anna Neu', true), role: 'SALES' }))
      })
      await expect(page.getByText('Anna Aktiv').first()).toBeVisible()
      await openRowMenu(page, 'Anna Aktiv')
      await menuItem(page, 'Details').click()
      await expect(page.locator('#employee-edit-active')).toBeEnabled()
      await expect(page.locator('input#employee-edit-hired-on')).toHaveCount(0)
      await expect(page.locator('p#employee-edit-hired-on')).toContainText('2024')

      await page.locator('#employee-edit-name').fill('Anna Neu')
      await page.locator('#employee-edit-role').click()
      await page.getByRole('option', { name: 'Verkauf', exact: true }).click()
      await page.getByRole('button', { name: 'Stammdaten speichern' }).click()
      await expect.poll(() => patches).toEqual([{ name: 'Anna Neu', role: 'SALES' }])
      await expect(page.getByText('Mitarbeiter aktualisiert').first()).toBeVisible()
      await testInfo.attach(`hr-employees-sales-detail-saved-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: 'Urlaub', exact: true }).click()
      const carryover = page.getByLabel('Übertrag dieses Jahr')
      await expect(carryover).toBeDisabled()
      await carryover.scrollIntoViewIfNeeded()
      await testInfo.attach(`hr-employees-sales-detail-leave-readonly-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors.consoleErrors).toEqual([])
    })

    test('SALES (employee.update) links a login account in the detail and saves', async ({ page }, testInfo) => {
      const errors = await openAs(page, 'SALES', '/hr/employees')
      const patches: unknown[] = []
      const memberRow = {
        id: 'm-u1', tenantId: 'tenant-1', userId: 'u-1', email: 'markus.huber@example.com', firstName: 'Markus', lastName: 'Huber',
        role: 'TECH', isActive: true, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      }
      await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
        route.fulfill(json({ data: [memberRow], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/employees/e1'), (route) => {
        if (route.request().method() !== 'PATCH') return route.fallback()
        patches.push(route.request().postDataJSON())
        return route.fulfill(json({ ...employee('e1', 'Anna Aktiv', true), userId: 'u-1' }))
      })
      await expect(page.getByText('Anna Aktiv').first()).toBeVisible()
      await openRowMenu(page, 'Anna Aktiv')
      await menuItem(page, 'Details').click()

      await page.getByLabel('Benutzerkonto').click()
      await page.getByRole('option', { name: 'Markus Huber (markus.huber@example.com)' }).click()
      await page.getByRole('button', { name: 'Stammdaten speichern' }).click()
      await expect.poll(() => patches).toEqual([{ userId: 'u-1' }])
      await expect(page.getByText('Benutzerkonto verknüpft').first()).toBeVisible()
      await testInfo.attach(`hr-employees-sales-account-linked-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors.consoleErrors).toEqual([])
    })

    test('SALES (employee.create/update) sees create and rename on the HR page', async ({ page }, testInfo) => {
      const errors = await openAs(page, 'SALES', '/hr/employees')
      await expect(page.getByText('Anna Aktiv').first()).toBeVisible()
      await expect(page.getByRole('button', { name: /Mitarbeiter/ }).first()).toBeVisible()
      await expect(page.getByRole('button', { name: 'Umbenennen' }).first()).toBeVisible()
      expect(errors.consoleErrors).toEqual([])
      await testInfo.attach(`hr-employees-sales-editable-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
