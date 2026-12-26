import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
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
  plannable: true,
  isActive: true,
  sortOrder: 1,
  userId: null,
  motherLanguageCode: null,
  hiredOn: '2024-03-01',
  annualLeaveMinutes: 12875,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 12875,
  averageWorkdayMinutes: 515,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

async function mockEmployees(page: Page, calls: string[], patchStatus = 200) {
  let current = { ...employee }
  // AUT-3050: the handover dialog lists the other mechanics and the open orders.
  const successor = { ...employee, id: 'e2', name: 'Mia Huber' }
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) => {
    const mechanicsOnly = new URL(route.request().url()).searchParams.get('role') === 'MECHANIC'
    const data = mechanicsOnly ? [current, successor] : [current]
    return route.fulfill(json({ data, meta: { total: data.length, page: 1, limit: 100, totalPages: 1 } }))
  })
  await page.route(/\/api\/employees\/e1\/open-orders$/, (route) =>
    route.fulfill(json({ count: 1, orders: [{ id: 'o1', orderNumber: 'A-2026-001', status: 'SCHEDULED' }] })),
  )
  await mockEmployeeSideEndpoints(page, 'e1')
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(/\/api\/employees\/e1$/, (route) => {
    const request = route.request()
    calls.push(`${request.method()} ${request.postData() ?? ''}`.trim())
    if (patchStatus >= 400) return route.fulfill(json({ message: 'Fehler' }, patchStatus))
    const patch = request.postDataJSON() as { role?: string }
    // Like the API: a role change resets "plannable" to the role default.
    current = { ...current, ...(patch.role && { plannable: patch.role === 'MECHANIC' }), ...patch }
    return route.fulfill(json(current))
  })
}

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Employee list read-only ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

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

      await page.getByRole('button', { name: 'Stammdaten speichern' }).click()
      // AUT-3050: leaving the mechanic role asks what happens to the open orders first.
      const dialog = page.getByTestId('employee-role-change-dialog')
      await expect(dialog.getByText('A-2026-001')).toBeVisible()
      expect(calls).toEqual([])
      await dialog.getByRole('combobox').click()
      await page.getByRole('option', { name: 'Mia Huber' }).click()
      await testInfo.attach(`employee-role-change-handover-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: 'Rolle ändern' }).click()

      await expect.poll(() => calls.length).toBe(1)
      expect(calls[0]).toContain('PATCH')
      expect(calls[0]).toContain('"role":"PARTS_CLERK"')
      expect(calls[0]).toContain('"reassignOpenOrdersTo":"e2"')
      // THEN state: saved, form clean, header shows the new role
      await expect(page.getByRole('button', { name: 'Stammdaten speichern' })).toBeDisabled()
      await expect(page.getByTestId('employee-detail-sheet').getByText('Teiledienst / Lager', { exact: true }).first()).toBeVisible()
      await testInfo.attach(`employee-detail-role-saved-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console/network errors').toEqual([])
    })
  })
}

/** AUT-1410: status and role filters in the URL; more than 100 employees are all loaded. */
const filterEmployee = (id: string, name: string, role: string, isActive: boolean) => ({
  id,
  name,
  role,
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

const FILTER_PAGE_SIZE = 100

async function mockFilterEmployees(page: Page, rows: ReturnType<typeof filterEmployee>[], requests: string[], fail = false) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) => {
    const url = new URL(route.request().url())
    requests.push(url.search)
    if (fail) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' })
    const includeInactive = url.searchParams.get('includeInactive') === 'true'
    const role = url.searchParams.get('role')
    const pageNo = Number(url.searchParams.get('page') ?? 1)
    const filtered = rows.filter((row) => (includeInactive || row.isActive) && (!role || row.role === role))
    const slice = filtered.slice((pageNo - 1) * FILTER_PAGE_SIZE, pageNo * FILTER_PAGE_SIZE)
    return route.fulfill(
      json({ data: slice, meta: { total: filtered.length, page: pageNo, limit: FILTER_PAGE_SIZE, totalPages: Math.max(1, Math.ceil(filtered.length / FILTER_PAGE_SIZE)) } }),
    )
  })
}

const filterRows = [
  filterEmployee('e1', 'Anna Aktiv', 'MECHANIC', true),
  filterEmployee('e2', 'Ivo Inaktiv', 'MECHANIC', false),
  filterEmployee('e3', 'Berta Beratung', 'SERVICE_ADVISOR', true),
]

for (const [label, width] of [['de-1280', 1280]] as const) {
  test.describe(`Employee filters ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('default shows only active employees; Inaktive via status filter', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests: string[] = []
      await mockFilterEmployees(page, filterRows, requests)
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await expect(page.getByText('Anna Aktiv').first()).toBeVisible()
      await expect(page.getByText('Ivo Inaktiv')).toHaveCount(0)
      await testInfo.attach(`employees-default-active-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByTestId('employee-filter-status').click()
      await page.getByRole('option', { name: 'Alle' }).click()
      await expect(page.getByText('Ivo Inaktiv').first()).toBeVisible()
      expect(errors).toEqual([])
      await testInfo.attach(`employees-status-all-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('role filter stays in the URL after reload', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockFilterEmployees(page, filterRows, [])
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await test.step('role filter survives reload', async () => {
        await page.getByTestId('employee-filter-role').click()
        await page.getByRole('option', { name: 'Serviceberater' }).click()
        await expect(page).toHaveURL(/filter_role=SERVICE_ADVISOR/)
        await expect(page.getByText('Anna Aktiv')).toHaveCount(0)

        await page.reload()
        await expect(page.getByTestId('employee-filter-role')).toContainText('Serviceberater')
        await expect(page.getByText('Berta Beratung').first()).toBeVisible()
        await expect(page.getByText('Anna Aktiv')).toHaveCount(0)
        expect(errors).toEqual([])
        await testInfo.attach(`employees-role-filter-reload-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      })

      await test.step('inactive status filter survives reload', async () => {
        await new AutoCorePage(page, '').navigate('/hr/employees?filter_status=inactive')
        await expect(page.getByText('Ivo Inaktiv').first()).toBeVisible()
        await expect(page.getByText('Anna Aktiv')).toHaveCount(0)
        await page.reload()
        await expect(page.getByTestId('employee-filter-status')).toContainText('Inaktiv')
        await expect(page.getByText('Ivo Inaktiv').first()).toBeVisible()
        expect(errors).toEqual([])
        await testInfo.attach(`employees-status-inactive-reload-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    })

    test('load error does not crash the list', async ({ page }, testInfo) => {
      await mockFilterEmployees(page, [], [], true)
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await expect(page.getByTestId('employee-filter-status')).toBeVisible()
      await expect(page.getByText('Mitarbeiter konnten nicht geladen werden')).toBeVisible()
      await testInfo.attach(`employees-load-error-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
