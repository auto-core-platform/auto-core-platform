import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_FINANCE } from './helpers/de-finance'
import { collectFlowErrors } from './helpers/flow-errors'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockListResponse, createMockVendor } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

/** AUT-1850: the vendor detail deletes via the "Weitere Aktionen" menu (no right click needed); synthetic data. */
const detail = DE_FINANCE.vendors.detail
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockApi(page: Page, rows: ReturnType<typeof createMockVendor>[], linked: number) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill(json(createMockListResponse([]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/payables'), (route) => route.fulfill(json([])))
  await mockCursorList(page, { path: '/api/vendors', rows })
  await page.route(/\/api\/vendors\/vendor-[a-z]+$/, async (route) => {
    const id = route.request().url().split('/').pop()
    const index = rows.findIndex((row) => row.id === id)
    if (index < 0) return route.fulfill(json({}, 404))
    if (route.request().method() === 'DELETE') {
      rows.splice(index, 1)
      return route.fulfill(json({}))
    }
    return route.fulfill(json({ ...rows[index], is_active: true, linked_records_count: linked }))
  })
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/(articles|unbilled-receipts|bank-history)$/, (route) => route.fulfill(json([])))
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/payables$/, (route) => route.fulfill(json({ open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 })))
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/invoices$/, (route) => route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } })))
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/open-orders(\?.*)?$/, (route) => route.fulfill(json({ data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } })))
}

const rows = () => [
  createMockVendor({ id: 'vendor-dup', name: 'Dublette Teile GmbH', account_number: 'D-1' }),
  createMockVendor({ id: 'vendor-keep', name: 'Behalten Teile GmbH', account_number: 'B-1' }),
]

for (const width of [1280, 375]) {
  test.describe(`AUT-1850 vendor detail delete at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN Löschen is confirmed in the detail menu THEN the list opens without the vendor', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await mockApi(page, rows(), 0)
      await new AutoCorePage(page, detail.moreActions).navigate('/vendors/vendor-dup')
      await page.getByRole('button', { name: detail.moreActions }).click()
      await expect(page.getByRole('menuitem', { name: DE_FINANCE.actions.delete, exact: true })).toBeEnabled()
      await testInfo.attach(`vendor-detail-more-menu-delete-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('menuitem', { name: DE_FINANCE.actions.delete, exact: true }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.delete, exact: true }).click()

      await expect(page).toHaveURL(/\/vendors$/)
      await expect(page.getByText('Behalten Teile GmbH').first()).toBeVisible()
      await expect(page.getByText('Dublette Teile GmbH')).toHaveCount(0)
      if (width < 768) expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
      await testInfo.attach(`vendor-list-after-detail-delete-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN documents link to the vendor THEN Löschen is disabled with its reason', async ({ page }, testInfo) => {
      await mockApi(page, rows(), 3)
      await new AutoCorePage(page, detail.moreActions).navigate('/vendors/vendor-dup')
      await page.getByRole('button', { name: detail.moreActions }).click()
      await expect(page.getByRole('menuitem', { name: DE_FINANCE.actions.delete, exact: true })).toBeDisabled()
      await expect(page.getByTestId('vendor-delete-blocked-reason')).toContainText('3 verknüpfte Belege')
      await testInfo.attach(`vendor-detail-delete-blocked-reason-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
