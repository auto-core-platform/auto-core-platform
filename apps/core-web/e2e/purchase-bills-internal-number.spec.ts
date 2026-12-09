import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { e2eCappedCountBody, e2eCursorPageBody, mockCursorList } from './utils/cursor-list-mock'
import { e2eActiveScopeContextDigest } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'

/** AUT-1540: posted bills carry an internal ER number that the list shows and the search finds. */
const VENDOR = createMockVendor({ id: 'v-int', name: 'Teile GmbH' })
const ROWS = [
  createMockPurchaseBill({ id: 'pi-1', invoice_number: 'ER-2026-0001', vendor_invoice_number: 'RE-77', status: 'POSTED', vendor: VENDOR }),
  createMockPurchaseBill({ id: 'pi-2', invoice_number: 'ER-2026-0002', vendor_invoice_number: 'RE-77', status: 'POSTED', vendor: createMockVendor({ id: 'v-2', name: 'Andere AG' }) }),
  createMockPurchaseBill({ id: 'pi-3', invoice_number: null, vendor_invoice_number: 'ENTWURF-1', vendor: VENDOR }),
]

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

async function mockApi(page: Page) {
  await mockCursorList(page, { path: '/api/purchase-invoices', rows: ROWS })
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
  const matches = (url: URL) => {
    const search = (url.searchParams.get('search') ?? '').toLowerCase()
    return ROWS.filter(
      (row) => !search || (row.invoice_number ?? '').toLowerCase().includes(search) || row.vendor_invoice_number.toLowerCase().includes(search),
    )
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/capped-count'), async (route) => {
    const body = { ...e2eCappedCountBody(matches(new URL(route.request().url())).length), scopeContextDigest: e2eActiveScopeContextDigest(page) }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), async (route) => {
    const body = e2eCursorPageBody(matches(new URL(route.request().url())), { limit: 50 })
    body.meta.scopeContextDigest = e2eActiveScopeContextDigest(page)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Eingangsrechnungen internal number (AUT-1540) at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('list shows the internal number of posted bills', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockApi(page)
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')

      await expect(rowLocator(page, viewport.width)).toHaveCount(ROWS.length)
      await expect(page.getByText('ER-2026-0001').first()).toBeVisible()
      await expect(page.getByText('ER-2026-0002').first()).toBeVisible()
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bills-internal-number-list-de-${viewport.width}`, page)
    })

    test('search by the internal number finds exactly that bill despite equal vendor numbers', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockApi(page)
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills?search=ER-2026-0002')

      await expect(rowLocator(page, viewport.width)).toHaveCount(1)
      await expect(rowLocator(page, viewport.width).first()).toContainText('ER-2026-0002')
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bills-internal-number-search-de-${viewport.width}`, page)
    })
  })
}
