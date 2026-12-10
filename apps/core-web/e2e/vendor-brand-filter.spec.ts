import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockBrand, createMockListResponse, createMockVendor } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

/** AUT-1847: the supplier list filters by brand (server side, in the URL), also for suppliers without the brand in their name. */
const BOSCH = createMockBrand({ id: 1, name: 'Bosch' })
const VALEO = createMockBrand({ id: 2, name: 'Valeo' })
const VENDORS = [
  createMockVendor({ id: 'v-berger', name: 'Autoteile Berger GmbH', email: 'berger@example.test', account_number: 'K-1', supportedBrands: [BOSCH] }),
  createMockVendor({ id: 'v-huber', name: 'Huber Ersatzteile', email: 'huber@example.test', account_number: 'K-2', supportedBrands: [VALEO] }),
  createMockVendor({ id: 'v-nord', name: 'Nord Großhandel', email: 'nord@example.test', account_number: 'K-3', supportedBrands: [BOSCH, VALEO] }),
]

type Row = (typeof VENDORS)[number]
const byBrand = (rows: Row[], params: URLSearchParams) => {
  const ids = (params.get('brandIds') ?? '').split(',').filter(Boolean)
  return ids.length === 0 ? rows : rows.filter((row) => row.supportedBrands.some((brand) => ids.includes(String(brand.id))))
}

async function mockBrands(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({ json: { ...createMockListResponse([BOSCH, VALEO]), meta: { total: 2, page: 1, limit: 25, totalPages: 1 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/payables'), (route) => route.fulfill({ json: [] }))
}

for (const viewport of [
  { name: '1280', width: 1280, height: 800 },
  { name: '375', width: 375, height: 812 },
]) {
  test.describe(`Vendor brand filter (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
    })

    test(`WHEN brand Bosch is chosen THEN suppliers carrying Bosch are listed without Bosch in the name and the URL survives a reload (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockBrands(page)
      const requests = await mockCursorList(page, { path: '/api/vendors', rows: [...VENDORS], filterRows: byBrand })
      await new AutoCorePage(page, 'Lieferanten').navigate('/vendors')
      await expect(page.getByText('Huber Ersatzteile').first()).toBeVisible()

      await page.getByRole('button', { name: 'Marke' }).click()
      await page.getByRole('option', { name: 'Bosch' }).click()
      await page.keyboard.press('Escape')

      await expect(page).toHaveURL(/filter_supportedBrands=1/)
      await expect(page.getByText('Autoteile Berger GmbH').first()).toBeVisible()
      await expect(page.getByText('Nord Großhandel').first()).toBeVisible()
      await expect(page.getByText('Huber Ersatzteile')).toHaveCount(0)
      expect(requests.list.some((url) => url.searchParams.get('brandIds') === '1')).toBe(true)
      expect(requests.count.some((url) => url.searchParams.get('brandIds') === '1')).toBe(true)
      if (viewport.width < 768) await expectNoPageScroll(page)
      await testInfo.attach(`vendor-brand-filter-bosch-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.reload()
      await expect(page.getByText('Autoteile Berger GmbH').first()).toBeVisible()
      await expect(page.getByText('Huber Ersatzteile')).toHaveCount(0)
      expect(errors).toEqual([])
    })

    test(`WHEN no supplier carries the brand THEN the empty state shows (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockBrands(page)
      await mockCursorList(page, { path: '/api/vendors', rows: [VENDORS[1]], filterRows: byBrand })
      await new AutoCorePage(page, 'Lieferanten').navigate('/vendors?filter_supportedBrands=1')

      await expect(page.getByText('Huber Ersatzteile')).toHaveCount(0)
      await expect(page.getByTestId('data-table-count')).toBeVisible()
      await testInfo.attach(`vendor-brand-filter-empty-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}
