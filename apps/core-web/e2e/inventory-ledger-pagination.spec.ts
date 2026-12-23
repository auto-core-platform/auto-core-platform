import { test, expect, type Page } from '@playwright/test'
import { inventoryHistoryPage } from './helpers/inventory-history-page'
import { DE_INVENTORY } from './helpers/de-inventory'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockInventoryItem } from './utils/mock-factories'
import { heightOf } from './utils/height-of'
import { pageOverflow } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

const ITEM_ID = '41c22e4d-025a-5f01-aa85-a70d116822c0'
const ledger = DE_INVENTORY.ledger
const item = createMockInventoryItem({ id: ITEM_ID, sku: 'OF-1454', name: 'Ölfilter', quantity_available: 25 })

/** 25 receipts, newest first: REF-25 ... REF-01. */
const transactions = Array.from({ length: 25 }, (_, index) => {
  const number = 25 - index
  return {
    id: `tx-${number}`,
    quantity: '1',
    type: 'PURCHASE_RECEIPT',
    reference_id: `REF-${String(number).padStart(2, '0')}`,
    reference: { kind: 'PURCHASE_ORDER', number: `REF-${String(number).padStart(2, '0')}`, document_id: `po-${number}` },
    cost_basis: '5',
    extended_value: '5',
    createdAt: `2026-01-01T10:${String(number).padStart(2, '0')}:00.000Z`,
    item: { sku: item.sku, name: item.name },
    location: { name: 'Fach 1' },
  }
})

async function openLedger(page: Page, secondPage: 'ok' | 'fail') {
  const cursors: Array<string | null> = []
  // The query client retries a failed request once, so the page fails twice before it recovers.
  let failures = secondPage === 'fail' ? 2 : 0
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill({
      json: { user: { id: 'u1', email: 'user@example.invalid' }, tenant: { id: 't1', name: 'Demo' }, activeRole: 'ADMIN' },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) => route.fulfill({ json: item }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }))
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor')
    cursors.push(cursor)
    if (!cursor) return route.fulfill({ json: inventoryHistoryPage(transactions.slice(0, 20), 'cursor-2') })
    if (failures > 0) {
      failures -= 1
      return route.fulfill({ status: 500, json: { message: 'boom' } })
    }
    return route.fulfill({ json: inventoryHistoryPage(transactions.slice(20), null) })
  })
  await page.goto(`/inventory/${ITEM_ID}/ledger`)
  return cursors
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 900 },
]) {
  test.describe(`Inventory ledger paging (AUT-1454) at ${viewport.name}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })
    const list = viewport.width < 640 ? 'inventory-ledger-mobile-list' : 'inventory-ledger-table'

    test('WHEN an item has 25 entries THEN load more reaches the 5 older ones', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const cursors = await openLedger(page, 'ok')
      const rows = page.getByTestId(list)
      await expect(rows.getByText('Bestellung REF-25', { exact: true })).toBeVisible()
      await expect(rows.getByText('Bestellung REF-06', { exact: true })).toBeVisible()
      await expect(rows.getByText('Bestellung REF-05', { exact: true })).toHaveCount(0)
      const loadMore = page.getByTestId('inventory-ledger-load-more')
      await expect(loadMore).toHaveText(ledger.loadMore)
      await expect.poll(heightOf(loadMore)).toBeGreaterThanOrEqual(44)
      await loadMore.scrollIntoViewIfNeeded()
      await testInfo.attach(`ledger-first-page-load-more-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await loadMore.click()
      await expect(rows.getByText('Bestellung REF-01', { exact: true })).toBeVisible()
      await expect(rows.getByText('Bestellung REF-25', { exact: true })).toBeVisible()
      await expect(page.getByTestId('inventory-ledger-load-more')).toHaveCount(0)
      expect(cursors).toEqual([null, 'cursor-2'])
      expect(await pageOverflow(page)).toBe(0)
      await testInfo.attach(`ledger-all-25-loaded-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN loading more fails THEN an error with retry shows and the loaded entries stay', async ({ page }, testInfo) => {
      await openLedger(page, 'fail')
      const rows = page.getByTestId(list)
      await expect(rows.getByText('Bestellung REF-25', { exact: true })).toBeVisible()
      await page.getByTestId('inventory-ledger-load-more').click()
      await expect(page.getByRole('alert').filter({ hasText: ledger.loadMoreFailed })).toBeVisible()
      await expect(rows.getByText('Bestellung REF-25', { exact: true })).toBeVisible()
      const retry = page.getByRole('button', { name: ledger.retryLoadMore })
      await retry.evaluate((node) => node.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`ledger-load-more-failed-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await retry.click()
      await expect(rows.getByText('Bestellung REF-01', { exact: true })).toBeVisible()
      await expect(page.getByRole('alert').filter({ hasText: ledger.loadMoreFailed })).toHaveCount(0)
    })
  })
}
