import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { isTableRow } from './utils/list-row'

/**
 * AUT-3043: deactivating an employee with a linked login offers (pre-selected) locking the login,
 * activating an employee with a locked login offers unlocking it, and self/last-admin/non-admin guards apply.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const makeEmployee = (overrides: Record<string, unknown>) => ({
  id: 'e-1',
  name: 'Laura Verkauf',
  role: 'SALES',
  isActive: true,
  sortOrder: 0,
  userId: 'u-sales',
  userEmail: 'sales@auto.core.at',
  userDisplayName: 'Laura Verkauf',
  loginActive: true,
  motherLanguageCode: null,
  hiredOn: null,
  annualLeaveMinutes: 0,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 0,
  entitledLeaveMinutes: 0,
  averageWorkdayMinutes: 480,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

const makeMember = (overrides: Record<string, unknown>) => ({
  id: 'm-1',
  tenantId: 'test-tenant',
  userId: 'u-sales',
  email: 'sales@auto.core.at',
  firstName: 'Laura',
  lastName: 'Verkauf',
  role: 'SALES',
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

async function setupMocks(
  page: Page,
  options: {
    role?: 'OWNER' | 'ADMIN' | 'SALES'
    employees: Record<string, unknown>[]
    members: Record<string, unknown>[]
    calls: string[]
  },
) {
  if (options.role) {
    await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), options.role)
  }
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: options.members, meta: { total: options.members.length, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(/\/api\/employees\/[^/]+\/open-orders$/, (route) =>
    route.fulfill(json({ count: 0, orders: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: options.employees, meta: { total: options.employees.length, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(/\/api\/employees\/[^/]+$/, async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    options.calls.push(`${request.method()} ${pathname} ${request.postData() ?? ''}`.trim())
    const id = pathname.split('/').pop()
    const current = options.employees.find((entry) => entry.id === id) ?? options.employees[0]
    const body = JSON.parse(request.postData() ?? '{}') as { isActive?: boolean; lockLogin?: boolean; unlockLogin?: boolean }
    return route.fulfill(
      json({
        ...current,
        ...(body.isActive !== undefined && { isActive: body.isActive }),
        ...(body.lockLogin && { loginActive: false }),
        ...(body.unlockLogin && { loginActive: true }),
      }),
    )
  })
}

async function openRowMenu(page: Page, name: string) {
  await expect(page.getByText(name).first()).toBeVisible()
  const row = page.getByRole('row').filter({ hasText: name })
  if (await isTableRow(page, name)) {
    await row.first().getByRole('cell').last().click({ button: 'right' })
    return
  }
  await page.getByRole('listitem').filter({ hasText: name }).first().getByRole('button', { name: /Zeilenaktionen/ }).click()
}

const menuItem = (page: Page, name: string) =>
  page.getByRole('menuitem', { name, exact: true }).or(page.getByRole('button', { name, exact: true }))

function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Employee deactivate/activate login lock ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('owner/admin sees pre-selected lock option on deactivate and unlock option on activate', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      const calls: string[] = []
      const employees = [
        makeEmployee({ id: 'e-sales', name: 'Laura Verkauf', userId: 'u-sales', userEmail: 'sales@auto.core.at', userDisplayName: 'Laura Verkauf', isActive: true, loginActive: true }),
        makeEmployee({ id: 'e-locked', name: 'Stefan Gesperrt', userId: 'u-locked', userEmail: 'locked@auto.core.at', userDisplayName: 'Stefan Gesperrt', isActive: false, loginActive: false }),
      ]
      const members = [
        makeMember({ id: 'm-owner', userId: 'u-owner', email: 'testauto@auto.core.at', role: 'OWNER' }),
        makeMember({ id: 'm-sales', userId: 'u-sales', email: 'sales@auto.core.at', role: 'SALES' }),
        makeMember({ id: 'm-locked', userId: 'u-locked', email: 'locked@auto.core.at', role: 'SALES', isActive: false }),
      ]
      await setupMocks(page, { role: 'OWNER', employees, members, calls })
      await new AutoCorePage(page, '').navigate('/hr/employees?filter_status=all')

      await openRowMenu(page, 'Laura Verkauf')
      await menuItem(page, 'Deaktivieren').click()
      const deactivateDialog = page.getByTestId('employee-deactivate-dialog')
      await expect(deactivateDialog).toBeVisible()
      const lockCheckbox = deactivateDialog.getByRole('checkbox', { name: 'Zugang von sales@auto.core.at auch sperren' })
      await expect(lockCheckbox).toBeChecked()
      await testInfo.attach(`employee-deactivate-login-lock-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await deactivateDialog.getByRole('button', { name: 'Deaktivieren' }).click()
      await expect.poll(() => calls.some((c) => c.includes('/api/employees/e-sales') && c.includes('"lockLogin":true'))).toBe(true)

      await openRowMenu(page, 'Stefan Gesperrt')
      await menuItem(page, 'Aktivieren').click()
      const activateDialog = page.getByTestId('employee-activate-dialog')
      await expect(activateDialog).toBeVisible()
      const unlockCheckbox = activateDialog.getByRole('checkbox', { name: 'Zugang von locked@auto.core.at auch entsperren' })
      await expect(unlockCheckbox).toBeChecked()
      await testInfo.attach(`employee-activate-login-unlock-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await activateDialog.getByRole('button', { name: 'Aktivieren' }).click()
      await expect.poll(() => calls.some((c) => c.includes('/api/employees/e-locked') && c.includes('"unlockLogin":true'))).toBe(true)

      expect(errors, 'console/network errors').toEqual([])
    })
  })
}

test.describe('Employee deactivate login lock guards (de-1280)', () => {
  test.use({ viewport: { width: 1280, height: 812 } })

  test('non-admin (SALES) sees hint instead of lock checkbox', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    const calls: string[] = []
    await setupMocks(page, {
      role: 'SALES',
      employees: [makeEmployee({ id: 'e-sales', name: 'Laura Verkauf', userId: 'u-sales', userEmail: 'sales@auto.core.at' })],
      members: [makeMember({ id: 'm-sales', userId: 'u-sales', email: 'sales@auto.core.at', role: 'SALES' })],
      calls,
    })
    await new AutoCorePage(page, '').navigate('/hr/employees?filter_status=all')

    await openRowMenu(page, 'Laura Verkauf')
    await menuItem(page, 'Deaktivieren').click()
    const dialog = page.getByTestId('employee-deactivate-dialog')
    await expect(dialog.getByTestId('employee-deactivate-login-hint')).toContainText('Sperren nur durch Inhaber/Admin')
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    await testInfo.attach('employee-deactivate-login-no-permission-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    expect(errors, 'console/network errors').toEqual([])
  })

  test('blocks locking own account and last admin account', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    const calls: string[] = []
    await setupMocks(page, {
      role: 'OWNER',
      employees: [
        makeEmployee({ id: 'e-self', name: 'Ich Selbst', userId: 'u-self', userEmail: 'testauto@auto.core.at' }),
        makeEmployee({ id: 'e-last', name: 'Letzter Admin', userId: 'u-last', userEmail: 'last-admin@auto.core.at' }),
      ],
      members: [
        makeMember({ id: 'm-last', userId: 'u-last', email: 'last-admin@auto.core.at', role: 'ADMIN', isActive: true }),
      ],
      calls,
    })
    await new AutoCorePage(page, '').navigate('/hr/employees?filter_status=all')

    await openRowMenu(page, 'Ich Selbst')
    await menuItem(page, 'Deaktivieren').click()
    const dialog = page.getByTestId('employee-deactivate-dialog')
    await expect(dialog.getByTestId('employee-deactivate-login-blocked')).toContainText('Eigenes Konto')
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    await testInfo.attach('employee-deactivate-login-self-blocked-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: 'Abbrechen' }).click()

    await openRowMenu(page, 'Letzter Admin')
    await menuItem(page, 'Deaktivieren').click()
    await expect(dialog.getByTestId('employee-deactivate-login-blocked')).toContainText('Letzter Admin')
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    await testInfo.attach('employee-deactivate-login-last-admin-blocked-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    expect(errors, 'console/network errors').toEqual([])
  })
})
