import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockBrand, createMockListResponse, createMockVendor } from './utils/mock-factories'
import { watchForErrors } from './utils/vehicle-purchase-mocks'

/** AUT-1837: the supplier cursor list shows a created vendor (clickable, stays) and drops a deleted one at once. */

type Vendor = ReturnType<typeof createMockVendor>

const BOSCH = createMockBrand({ id: 7, name: 'Bosch' })

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

async function mockVendors(page: Page, rows: Vendor[]) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, '/api/brands', createMockListResponse([BOSCH]))
  await mockJson(page, '/api/vendors/payables', [])
  await mockCursorList(page, { path: '/api/vendors', rows })
  // Registered after the list mock, so it answers first for POST/DELETE and hands everything else on.
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const body = route.request().postDataJSON() as { name: string; email: string; accountNumber: string; brandIds: number[] }
    const created = createMockVendor({
      id: rows.some((row) => row.id === 'vendor-new') ? 'vendor-second' : 'vendor-new',
      name: body.name,
      email: body.email,
      account_number: body.accountNumber,
      supportedBrands: body.brandIds.includes(BOSCH.id) ? [BOSCH] : [],
    })
    rows.unshift(created)
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/vendors\/vendor-[a-z0-9-]+$/), async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    const id = route.request().url().split('/').pop()
    const index = rows.findIndex((row) => row.id === id)
    if (index >= 0) rows.splice(index, 1)
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
}

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Vendor list after create and delete ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('created vendor appears with account number, is clickable and stays', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockVendors(page, [createMockVendor({ id: 'vendor-1', name: 'Alt Lieferant', account_number: 'K-1' })])
      await new AutoCorePage(page, 'Lieferanten').navigate('/vendors')
      await expect(page.getByText('Alt Lieferant').first()).toBeVisible()

      await page.getByRole('button', { name: 'Lieferant', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('combobox', { name: 'Unterstützte Marken für neuen Lieferanten wählen' }).click()
      await page.getByRole('option', { name: 'Bosch' }).click()
      await page.keyboard.press('Escape')
      await dialog.locator('#name').fill('Autoteile Berger GmbH')
      await dialog.locator('#email').fill('office@berger.test')
      await dialog.locator('#accountNumber').fill('K-4711')
      const created = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/vendors')
      await dialog.getByRole('button', { name: 'Lieferant speichern' }).click()

      const row = page.locator('[data-table-row="true"]').filter({ hasText: 'Autoteile Berger GmbH' })
      // The POST answered; from here the server row must show within 1 s.
      await created
      // Within 1 s: the server row, not the grey placeholder, with brand and (desktop) account number.
      await expect(page.getByText('Eintrag wird angelegt…')).toHaveCount(0, { timeout: 1000 })
      await expect(row.getByText('office@berger.test')).toBeVisible({ timeout: 1000 })
      // The 375 px card shows name and email only; brands and account number are table columns.
      const columnsShown = width >= 768
      if (columnsShown) {
        await expect(row.getByText('Bosch')).toBeVisible({ timeout: 1000 })
        await expect(row.getByText('K-4711')).toBeVisible({ timeout: 1000 })
      }
      for (const waitMs of [2000, 3000]) {
        await page.waitForTimeout(waitMs)
        await expect(row.getByText('office@berger.test')).toBeVisible()
        await expect(page.getByText('Eintrag wird angelegt…')).toHaveCount(0)
      }
      await testInfo.attach(`vendor-created-row-stays-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await mockJson(page, '/api/vendors/vendor-new', createMockVendor({ id: 'vendor-new', name: 'Autoteile Berger GmbH', supportedBrands: [BOSCH] }))
      await row.getByText('Autoteile Berger GmbH').click()
      await expect(page).toHaveURL(/\/vendors\/vendor-new$/)
      expect(problems).toEqual([])
    })

    test('created toast opens the vendor or starts an order with it (AUT-1851)', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockVendors(page, [createMockVendor({ id: 'vendor-1', name: 'Alt Lieferant', account_number: 'K-1' })])
      await mockJson(page, '/api/vendors/vendor-new', createMockVendor({ id: 'vendor-new', name: 'Autoteile Berger GmbH' }))
      await mockJson(page, '/api/vendors/vendor-second', createMockVendor({ id: 'vendor-second', name: 'Zweiter Lieferant' }))
      await mockJson(page, '/api/vendors/vendor-second/articles', [])
      await mockJson(page, '/api/vendors/vendor-second/bank-history', [])
      await mockJson(page, '/api/vendors/vendor-second/payables', { open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 })
      await mockJson(page, '/api/vendors/vendor-second/open-orders', { data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } })
      await new AutoCorePage(page, 'Lieferanten').navigate('/vendors')
      await expect(page.getByText('Alt Lieferant').first()).toBeVisible()

      await page.getByRole('button', { name: 'Lieferant', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.locator('#name').fill('Autoteile Berger GmbH')
      await dialog.getByRole('button', { name: 'Lieferant speichern' }).click()

      const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Lieferant angelegt' })
      await expect(toast).toHaveAttribute('data-mounted', 'true')
      await expect(toast.getByRole('button', { name: 'Öffnen' })).toBeVisible()
      await expect(toast.getByRole('button', { name: 'Bestellung anlegen' })).toBeVisible()
      await testInfo.attach(`vendor-created-toast-actions-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await toast.getByRole('button', { name: 'Bestellung anlegen' }).click()
      await expect(page).toHaveURL(/\/purchase-orders\/new\?vendorId=vendor-new$/)
      await expect(page.getByRole('option', { name: /Autoteile Berger GmbH/ })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Bestellung anlegen' })).toBeEnabled()
      await testInfo.attach(`vendor-created-toast-order-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.goBack()
      await page.getByRole('button', { name: 'Lieferant', exact: true }).click()
      await page.getByRole('dialog').locator('#name').fill('Zweiter Lieferant')
      await page.getByRole('dialog').getByRole('button', { name: 'Lieferant speichern' }).click()
      await page.locator('[data-sonner-toast]').filter({ hasText: 'Lieferant angelegt' }).getByRole('button', { name: 'Öffnen' }).click()
      await expect(page).toHaveURL(/\/vendors\/vendor-second$/)
      await expect(page.getByRole('heading', { name: 'Zweiter Lieferant' })).toBeVisible()
      await testInfo.attach(`vendor-created-toast-open-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })

    test('deleted vendor disappears at once', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockVendors(page, [
        createMockVendor({ id: 'vendor-1', name: 'Bleibt GmbH', account_number: 'K-1' }),
        createMockVendor({ id: 'vendor-2', name: 'Weg GmbH', account_number: 'K-2' }),
      ])
      await new AutoCorePage(page, 'Lieferanten').navigate('/vendors')
      await expect(page.getByText('Weg GmbH').first()).toBeVisible()

      const row = page.getByRole('row').filter({ hasText: 'Weg GmbH' })
      if (await row.count()) await row.getByRole('cell').last().click({ button: 'right' })
      else await page.getByRole('listitem').filter({ hasText: 'Weg GmbH' }).getByRole('button', { name: 'Zeilenaktionen' }).click()
      await page.getByRole('menuitem', { name: 'Löschen', exact: true }).or(page.getByRole('button', { name: 'Löschen', exact: true })).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Löschen' }).click()

      await expect(page.getByText('Lieferant gelöscht').first()).toBeVisible()
      await expect(page.getByText('Weg GmbH')).toHaveCount(0, { timeout: 1000 })
      await expect(page.getByText('Bleibt GmbH').first()).toBeVisible()
      expect(problems).toEqual([])
      await testInfo.attach(`vendor-deleted-row-gone-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
