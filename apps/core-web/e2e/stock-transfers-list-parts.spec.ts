import { test, expect, type Page } from '@playwright/test'
import { DE_INVENTORY } from './helpers/de-inventory'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockStockTransfer } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { heightOf } from './utils/height-of'

const columns = DE_INVENTORY.stockTransfers.list.columns

const line = (id: string, sku: string, name: string, qty: string) => ({
  id,
  catalogItemId: `cat-${id}`,
  sku,
  name,
  requestedQty: qty,
  approvedQty: '0.000',
  shippedQty: '0.000',
  receivedQty: '0.000',
  returnedQty: '0.000',
  sourceLocationId: null,
  destLocationId: null,
})

const SINGLE = createMockStockTransfer({
  id: 'transfer-single',
  transferNumber: 'TR-2026-0001',
  lines: [line('a', 'OF-1007-MAH', 'Ölfilter Mahle', '3.000')],
})
const MULTI = createMockStockTransfer({
  id: 'transfer-multi',
  transferNumber: 'TR-2026-0002',
  lines: [
    line('b', 'BP-2001-BOS', 'Bremsbelag Bosch', '2.000'),
    line('c', 'ZK-3002-NGK', 'Zündkerze NGK', '4.000'),
    line('d', 'LF-4003-MAN', 'Luftfilter Mann', '1.000'),
  ],
})

async function routeList(page: Page, transfers: unknown[] | 'error') {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await ensureDefaultScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill(json([{ id: 'site-from', code: 'WIE', name: 'Wien', legalEntityId: 'le-1', legalEntityName: 'GmbH' }])),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill(json({ count: 0 })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) =>
    transfers === 'error'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
      : route.fulfill(json(transfers)),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
}

for (const width of [1280, 375]) {
  test.describe(`Stock transfer list parts at ${width}px (AUT-1666)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN a transfer has one position THEN the part number and quantity show without opening it', async ({ page }, testInfo) => {
      await routeList(page, [SINGLE])
      const errors = trackErrors(page)
      await page.goto('/stock-transfers')
      await expect(page.getByText('OF-1007-MAH × 3')).toBeVisible()
      await expect(page.getByRole('button', { name: /weitere/ })).toHaveCount(0)
      if (width >= 768) await expect(page.getByRole('columnheader', { name: columns.lines })).toBeVisible()
      await testInfo.attach(`transfer-list-parts-single-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN a transfer has several positions THEN the first shows with "+2 weitere" and a popover lists all', async ({ page }, testInfo) => {
      await routeList(page, [MULTI])
      const errors = trackErrors(page)
      await page.goto('/stock-transfers')
      await expect(page.getByText('BP-2001-BOS × 2')).toBeVisible()
      const more = page.getByRole('button', { name: '+2 weitere' })
      await expect(more).toBeVisible()
      await expect.poll(heightOf(more)).toBeGreaterThanOrEqual(width < 768 ? 44 : 1)
      await more.click()
      await expect(page.getByText('ZK-3002-NGK × 4')).toBeVisible()
      await expect(page.getByText('Luftfilter Mann')).toBeVisible()
      await expect(page).toHaveURL(/\/stock-transfers$/)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      await testInfo.attach(`transfer-list-parts-multi-open-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN there are no transfers THEN the empty list shows no parts', async ({ page }, testInfo) => {
      await routeList(page, [])
      await page.goto('/stock-transfers')
      await expect(page.getByRole('heading', { name: DE_INVENTORY.stockTransfers.list.title })).toBeVisible()
      await expect(page.getByText(/×/)).toHaveCount(0)
      await testInfo.attach(`transfer-list-parts-empty-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the list request fails THEN the page shows its heading and an empty table without parts', async ({ page }, testInfo) => {
      await routeList(page, 'error')
      await page.goto('/stock-transfers')
      // The list has no error UI yet: after the query's retry it falls back to the empty table.
      await expect(page.getByRole('heading', { name: DE_INVENTORY.stockTransfers.list.title })).toBeVisible()
      await expect(page.getByText('Keine Ergebnisse.').first()).toBeVisible({ timeout: 20_000 })
      await expect(page.getByText(/×/)).toHaveCount(0)
      await testInfo.attach(`transfer-list-parts-error-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
