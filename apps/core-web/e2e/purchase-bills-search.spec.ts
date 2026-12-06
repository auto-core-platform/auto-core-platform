import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { e2eCappedCountBody, e2eCursorPageBody, mockCursorList } from './utils/cursor-list-mock'
import { e2eActiveScopeContextDigest } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'

/** AUT-1522: the list search reaches the API (list and capped count) and the table shows the matches only. */
const SPECIAL = createMockPurchaseBill({
  id: 'pi-special',
  vendor_invoice_number: 'UIA-ER-02',
  vendor: createMockVendor({ id: 'v-special', name: 'Lieferant Eins' }),
})
const OTHER_VENDOR = createMockVendor({ id: 'v-vw', name: 'Volkswagen AG' })
const ROWS = [
  SPECIAL,
  createMockPurchaseBill({ id: 'pi-vw-1', vendor_invoice_number: 'ER-100', vendor: OTHER_VENDOR }),
  createMockPurchaseBill({ id: 'pi-vw-2', vendor_invoice_number: 'ER-101', vendor: OTHER_VENDOR }),
  createMockPurchaseBill({ id: 'pi-3', vendor_invoice_number: 'ER-102', vendor: createMockVendor({ id: 'v-3', name: 'Dritter GmbH' }) }),
]

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

/** Server stand-in: filters by `search` on bill number and vendor name, like the API, for list and capped count. */
async function mockSearchingApi(page: Page) {
  const requests = await mockCursorList(page, { path: '/api/purchase-invoices', rows: ROWS })
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
  const matches = (url: URL) => {
    const search = (url.searchParams.get('search') ?? '').toLowerCase()
    return ROWS.filter(
      (row) => !search || row.vendor_invoice_number.toLowerCase().includes(search) || row.vendor.name.toLowerCase().includes(search),
    )
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/capped-count'), async (route) => {
    const url = new URL(route.request().url())
    requests.count.push(url)
    const body = { ...e2eCappedCountBody(matches(url).length), scopeContextDigest: e2eActiveScopeContextDigest(page) }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), async (route) => {
    const url = new URL(route.request().url())
    requests.list.push(url)
    const body = e2eCursorPageBody(matches(url), { limit: 50 })
    body.meta.scopeContextDigest = e2eActiveScopeContextDigest(page)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  return requests
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Eingangsrechnungen search (AUT-1522) at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('bill number search shows only that bill and sends search to list and count', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests = await mockSearchingApi(page)
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills?search=UIA-ER-02')

      await expect(rowLocator(page, viewport.width)).toHaveCount(1)
      await expect(rowLocator(page, viewport.width).first()).toContainText('UIA-ER-02')
      await expect(page.getByTestId('data-table-count')).toHaveText('1 Treffer')
      expect(requests.list.at(-1)?.searchParams.get('search')).toBe('UIA-ER-02')
      expect(requests.count.at(-1)?.searchParams.get('search')).toBe('UIA-ER-02')
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bills-search-number-de-${viewport.width}`, page)
    })

    test('vendor search shows only that vendor', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockSearchingApi(page)
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills?search=Volkswagen')

      await expect(rowLocator(page, viewport.width)).toHaveCount(2)
      await expect(page.getByTestId('data-table-count')).toHaveText('2 Treffer')
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bills-search-vendor-de-${viewport.width}`, page)
    })

    test('no match shows the empty state and the reset restores the list', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockSearchingApi(page)
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills?search=gibt-es-nicht')

      await expect(page.getByTestId('data-table-count')).toHaveText('0 Treffer')
      await expect(rowLocator(page, viewport.width)).toHaveCount(0)
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bills-search-empty-de-${viewport.width}`, page)

      await page.getByRole('button', { name: 'Zurücksetzen' }).click()
      await expect(rowLocator(page, viewport.width)).toHaveCount(ROWS.length)
      await expect(page.getByTestId('data-table-count')).toHaveText(`${ROWS.length} Treffer`)
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bills-search-reset-de-${viewport.width}`, page)
    })
  })
}
