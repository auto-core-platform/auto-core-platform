import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-1410: Mitarbeiterliste zeigt standardmäßig nur aktive Mitarbeiter; Status und Rolle sind Filter in der URL;
 * mehr als 100 Mitarbeiter werden vollständig geladen.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const employee = (id: string, name: string, role: string, isActive: boolean) => ({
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

const PAGE_SIZE = 100

async function mockEmployees(page: Page, rows: ReturnType<typeof employee>[], requests: string[], fail = false) {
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
    const slice = filtered.slice((pageNo - 1) * PAGE_SIZE, pageNo * PAGE_SIZE)
    return route.fulfill(
      json({ data: slice, meta: { total: filtered.length, page: pageNo, limit: PAGE_SIZE, totalPages: Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)) } }),
    )
  })
}

const baseRows = [
  employee('e1', 'Anna Aktiv', 'MECHANIC', true),
  employee('e2', 'Ivo Inaktiv', 'MECHANIC', false),
  employee('e3', 'Berta Beratung', 'SERVICE_ADVISOR', true),
]

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Employee filters ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('default shows only active employees; Inaktive via status filter', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests: string[] = []
      await mockEmployees(page, baseRows, requests)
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

    test('role and status filters stay in the URL after reload', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockEmployees(page, baseRows, [])
      await new AutoCorePage(page, '').navigate('/hr/employees')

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

    test('inactive status filter survives reload and shows only inactive employees', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockEmployees(page, baseRows, [])
      await new AutoCorePage(page, '').navigate('/hr/employees?filter_status=inactive')

      await expect(page.getByText('Ivo Inaktiv').first()).toBeVisible()
      await expect(page.getByText('Anna Aktiv')).toHaveCount(0)
      await page.reload()
      await expect(page.getByTestId('employee-filter-status')).toContainText('Inaktiv')
      await expect(page.getByText('Ivo Inaktiv').first()).toBeVisible()
      expect(errors).toEqual([])
      await testInfo.attach(`employees-status-inactive-reload-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('more than 100 employees are all loaded', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests: string[] = []
      const many = Array.from({ length: 101 }, (_, index) => employee(`m${index}`, `Mitarbeiter ${String(index).padStart(3, '0')}`, 'MECHANIC', true))
      await mockEmployees(page, many, requests)
      await new AutoCorePage(page, '').navigate('/hr/employees?search=Mitarbeiter%20100')

      await expect(page.getByText('Mitarbeiter 100').first()).toBeVisible()
      expect(requests.some((query) => query.includes('page=2'))).toBe(true)
      expect(errors).toEqual([])
      await testInfo.attach(`employees-101-loaded-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('empty state when no employee matches the filter', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockEmployees(page, [employee('e1', 'Anna Aktiv', 'MECHANIC', true)], [])
      await new AutoCorePage(page, '').navigate('/hr/employees?filter_role=PARTS_CLERK')

      await expect(page.getByText('Anna Aktiv')).toHaveCount(0)
      expect(errors).toEqual([])
      await testInfo.attach(`employees-filter-empty-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('load error does not crash the list', async ({ page }, testInfo) => {
      await mockEmployees(page, [], [], true)
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await expect(page.getByTestId('employee-filter-status')).toBeVisible()
      await testInfo.attach(`employees-load-error-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
