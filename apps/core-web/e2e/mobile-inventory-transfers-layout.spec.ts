import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock'
import { createMockInventoryItem, createMockStockTransfer } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { pageOverflow } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

/** AUT-2564: /inventory and /stock-transfers stay readable at 375/390 px (no mid-word wrap, one chip row, from → to). */

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

/** Words of the visible list text that are split over several lines (a word wrapped in the middle). */
async function midWordBreaks(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const broken: string[] = []
    const root = document.querySelector('[data-table-list="true"]')
    if (!root) return ['no list']
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? ''
      for (const match of text.matchAll(/\S+/g)) {
        const range = document.createRange()
        range.setStart(node, match.index ?? 0)
        range.setEnd(node, (match.index ?? 0) + match[0].length)
        const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)))
        if (lines.size > 1) broken.push(match[0])
      }
    }
    return broken
  })
}

async function routeCommon(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ADMIN'))
  await ensureDefaultScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill(json([{ id: 'site-from', code: 'WIE', name: 'Vienna Workshop', legalEntityId: 'le-1', legalEntityName: 'GmbH' }])),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))
}

const PARTS = [
  createMockInventoryItem({ id: 'p1', sku: '06J-115-403-C', brand: 'Volkswagenwerkstatt', name: 'Ölfilter Einsatzkartusche Motorraum', price: 123456789.5, status: 'OUT_OF_STOCK', quantity_available: 0, quantity_on_order: 12, warehouse_location: 'Regal Außenlager Süd', default_location: 'Regal Außenlager Süd' }),
  createMockInventoryItem({ id: 'p2', status: 'OUT_OF_STOCK', quantity_available: 0, sku: 'OF-1007-MAH', brand: 'Mercedes-Benz', name: 'Bremsbelagsatz Vorderachse links', price: 89.9 }),
]

for (const width of [375, 390, 1280] as const) {
  test.describe(`Inventory list layout at ${width}px (AUT-2564)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN /inventory opens THEN no word breaks mid-word and the page does not scroll sideways', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await routeCommon(page)
      await mockInventoryPageChrome(page)
      await mockCursorList(page, { path: '/api/inventory', rows: PARTS })
      await page.goto('/inventory')
      await expect(page.getByText('06J-115-403-C').first()).toBeVisible()
      await expect(page.getByText('Volkswagenwerkstatt').first()).toBeVisible()
      if (width < 768) expect(await midWordBreaks(page)).toEqual([])
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`inventory-list-no-midword-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN the inventory is empty THEN the empty state shows without sideways scroll', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await routeCommon(page)
      await mockInventoryPageChrome(page)
      await mockCursorList(page, { path: '/api/inventory', rows: [] })
      await page.goto('/inventory')
      await expect(page.getByRole('heading').first()).toBeVisible()
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`inventory-list-empty-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })

  test.describe(`Stock transfer list layout at ${width}px (AUT-2564)`, () => {
    test.use({ viewport: { width, height: 900 } })

    const transfers = [
      createMockStockTransfer({ id: 't1', transferNumber: 'TR-2026-0001', fromSiteId: 'site-from', fromSiteName: 'Vienna Workshop', toSiteId: 'site-to', toSiteName: 'Graz Branch' }),
    ]

    test('WHEN /stock-transfers opens THEN chips sit in one scrollable row and the first card is visible with from → to', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await routeCommon(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill(json({ count: 0 })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) => route.fulfill(json(transfers)))
      await page.goto('/stock-transfers')
      const chips = page.getByTestId('stock-transfer-filter-chips')
      await expect(chips).toBeVisible()
      if (width < 768) {
        const tops = await chips.getByRole('button').evaluateAll((buttons) => new Set(buttons.map((button) => Math.round(button.getBoundingClientRect().top))).size)
        expect(tops).toBe(1)
        const card = page.getByText('TR-2026-0001')
        await expect(card).toBeVisible()
        await expect(page.getByText('Vienna Workshop → Graz Branch')).toBeVisible()
        // Retries across a re-render of the list, unlike a one-off boundingBox() read.
        await expect(card).toBeInViewport({ ratio: 1 })
      }
      if (width >= 768) {
        // Desktop: the chips must not slide under the toolbar buttons.
        const actions = await page.getByTestId('data-table-toolbar-actions').boundingBox()
        for (const box of await chips.getByRole('button').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().toJSON()))) {
          const overlaps = actions && box.right > actions.x && box.left < actions.x + actions.width && box.bottom > actions.y && box.top < actions.y + actions.height
          expect(overlaps).toBeFalsy()
        }
      }
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`stock-transfers-chips-one-row-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN there are no transfers THEN no card shows and the page does not scroll sideways', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await routeCommon(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill(json({ count: 0 })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) => route.fulfill(json([])))
      await page.goto('/stock-transfers')
      await expect(page.getByTestId('stock-transfer-filter-chips')).toBeVisible()
      await expect(page.getByText('TR-2026-0001')).toHaveCount(0)
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`stock-transfers-empty-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}
