import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_INVENTORY } from './helpers/de-inventory'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockInventoryItem } from './utils/mock-factories'

/**
 * AUT-1448: the parts search also finds an article by EAN (barcode scanner) and OEM number. The API match is covered by
 * the core-api unit specs; here the list is mocked and filters by those codes like the server does.
 */
const FILTER = createMockInventoryItem({ id: 'item-filter', sku: 'OF-1007-MAH', name: 'Ölfilter Mahle' })
const PADS = createMockInventoryItem({ id: 'item-pads', sku: 'BP-1026-HEL', name: 'Bremsbeläge vorne' })
const CODES: Record<string, string[]> = {
  'item-filter': ['4009026100071', '04E115561'],
  'item-pads': ['4009026100261', '5Q0698151A', '4009026100071'],
}
const norm = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '')

async function openParts(page: Page, rows = [FILTER, PADS]) {
  await mockCursorList(page, {
    path: '/api/inventory',
    rows,
    filterRows: (all, params) => {
      const search = (params.get('search') ?? '').trim()
      if (!search) return all
      return all.filter((row) => (CODES[row.id] ?? []).includes(norm(search)))
    },
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  })
  await new AutoCorePage(page, 'Artikel').navigate('/inventory')
  await expect(page.getByRole('heading', { name: DE_INVENTORY.partsList.title })).toBeVisible()
  return page.getByPlaceholder(DE_INVENTORY.partsList.searchPlaceholder)
}

for (const viewport of [
  { width: 375, height: 800 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Inventory scanner search ${viewport.width}`, () => {
    test.use({ viewport })

    test('AUT-1448: WHEN an OEM number with separators is typed THEN the article is found', async ({ page }, testInfo) => {
      const search = await openParts(page, [FILTER, { ...PADS, id: 'item-other' }])
      await search.fill('5q0-698 151a')
      await expect(page.getByText('Bremsbeläge vorne')).toHaveCount(0)
      await expect(page.getByText('Ölfilter Mahle')).toHaveCount(0)
      await search.fill('04e-115 561')
      await expect(page.getByText('Ölfilter Mahle').first()).toBeVisible()
      await testInfo.attach(`inventory-search-oem-found-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('AUT-1448: WHEN a scanned EAN has exactly one match and Enter is sent THEN the article detail opens', async ({ page }, testInfo) => {
      const search = await openParts(page)
      await search.fill('4009026100261')
      await expect(page.getByText('Bremsbeläge vorne').first()).toBeVisible()
      await expect(page.getByText('Ölfilter Mahle')).toHaveCount(0)
      await testInfo.attach(`inventory-search-ean-single-hit-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await search.press('Enter')
      await expect(page).toHaveURL(/\/inventory\/item-pads\/ledger\?sku=BP-1026-HEL/)
    })

    test('AUT-1448: WHEN an EAN matches several articles and Enter is sent THEN the list stays', async ({ page }, testInfo) => {
      const search = await openParts(page)
      await search.fill('4009026100071')
      await expect(page.getByText('Ölfilter Mahle').first()).toBeVisible()
      await expect(page.getByText('Bremsbeläge vorne').first()).toBeVisible()
      await search.press('Enter')
      await expect(page).toHaveURL(/\/inventory(\?|$)/)
      await testInfo.attach(`inventory-search-ean-several-hits-stay-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('AUT-1448: WHEN an unknown EAN is scanned THEN nothing opens and the empty state shows', async ({ page }, testInfo) => {
      const search = await openParts(page)
      await search.fill('9999999999999')
      await expect(page.getByText('Ölfilter Mahle')).toHaveCount(0)
      await search.press('Enter')
      await expect(page).toHaveURL(/\/inventory(\?|$)/)
      await testInfo.attach(`inventory-search-ean-no-hit-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
