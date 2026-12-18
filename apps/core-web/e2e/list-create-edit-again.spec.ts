import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import {
  createMockBrand,
  createMockInventoryItem,
  createMockListResponse,
  createMockVendor,
} from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

/**
 * AUT-2701: after a refused create from a list with a placeholder row, "Bearbeiten" (Artikel: "Erneut bearbeiten")
 * brings the entries back and nothing is created a second time. Demo data only; every API response is mocked.
 */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const edit = deCommon.dataTable.loading.edit

async function mockCommon(page: Page) {
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
}

for (const width of [375, 1280]) {
  test.describe(`List create refused: Bearbeiten (AUT-2701) at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('Rechnung: WHEN the create is refused THEN Bearbeiten reopens the order picker on the customer with the refusal and posts once', async ({ page }, testInfo) => {
      await mockCommon(page)
      const customer = { id: 'cust-1', type: 'PRIVATE', first_name: 'Anna', last_name: 'Pichler', block_level: 'NONE' }
      const order = {
        id: 'so-4',
        order_number: 'SO-2026-4',
        status: 'COMPLETED',
        customer_id: customer.id,
        customer,
        vehicle: { plate: 'W-123AB', make: 'VW', model: 'Golf' },
        createdAt: '2026-03-01T10:00:00.000Z',
        items: [],
      }
      const posts: string[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill(json({ data: [], total: 0 })))
      await mockCursorList(page, { path: '/api/sales/invoices', rows: [], unpaged: 'array' })
      await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) =>
        route.fulfill(json({ data: [order], meta: { total: 1, page: 1, pageSize: 20, pageCount: 1 } })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-4/create-invoice'), (route) => {
        posts.push(route.request().url())
        return route.fulfill(json({}, 500))
      })
      await page.goto('/sales/invoices')
      await page.getByRole('button', { name: deSales.invoices.list.newInvoice, exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: /SO-2026-4/ }).click()

      await page.getByRole('button', { name: edit }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('invoice-picker-refused')).toHaveText(deSales.invoices.list.createFailed)
      await expect(dialog.getByRole('searchbox')).toHaveValue('Anna Pichler')
      await testInfo.attach(`invoice-create-edit-again-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(posts).toHaveLength(1)
    })

    test('Bestellung: WHEN the create is refused THEN Bearbeiten opens the vendor step with the vendor picked and the refusal, and posts once', async ({ page }, testInfo) => {
      await mockCommon(page)
      const brand = createMockBrand({ id: 7, name: 'Mahle' })
      const vendor = createMockVendor({ id: 'vendor-mahle', name: 'Mahle Parts Direct', supportedBrands: [brand] })
      const posts: string[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill(json(createMockListResponse([brand]))))
      await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}`), (route) => route.fulfill(json(vendor)))
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/capped-count'), (route) => route.fulfill(json({ count: 0, isCapped: false })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders'), (route) => {
        if (route.request().method() === 'POST') {
          posts.push(route.request().url())
          return route.fulfill(json({}, 500))
        }
        return route.fulfill(json(createMockListResponse([])))
      })
      await page.goto('/purchase-orders/new')
      await page.getByRole('option', { name: /Mahle Parts Direct/ }).click()
      await page.getByRole('button', { name: deFinance.purchaseOrders.create.createButton }).click()

      await page.getByRole('button', { name: edit }).click()
      await expect(page).toHaveURL(/\/purchase-orders\/new\?vendorId=vendor-mahle/)
      await expect(page.getByTestId('po-create-refused')).toHaveText(deFinance.purchaseOrders.create.createFailed)
      // The vendor is listed under "Zuletzt genutzt" and "Alle Lieferanten": both rows carry the check.
      await expect(page.getByRole('option', { name: /Mahle Parts Direct/ }).locator('svg.lucide-check').first()).toBeVisible()
      await testInfo.attach(`purchase-order-create-edit-again-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(posts).toHaveLength(1)
    })

    test('Umlagerung: WHEN the create is refused THEN Bearbeiten reopens the dialog with sites, part and context and posts once', async ({ page }, testInfo) => {
      await mockCommon(page)
      const sites = [
        { id: 'site-w', code: 'MAIN', name: 'Vienna Workshop', legalEntityId: 'entity-1', legalEntityName: 'Default GmbH' },
        { id: 'site-g', code: 'GRZ', name: 'Graz Workshop', legalEntityId: 'entity-1', legalEntityName: 'Default GmbH' },
      ]
      const posts: string[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(json(sites)))
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json(sites)))
      await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) => route.fulfill(json({ data: [], meta: { total: 0 } })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill(json({ count: 0 })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
        route.fulfill(json(createMockListResponse([createMockInventoryItem({ id: 'catalog-1', sku: 'FILTER-01', name: 'Oil Filter' })]))),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) => {
        if (route.request().method() === 'POST') {
          posts.push(route.request().url())
          return route.fulfill(json({}, 500))
        }
        return route.fulfill(json([]))
      })
      const corePage = new AutoCorePage(page, deInventory.stockTransfers.list.newTransfer)
      await corePage.navigate('/stock-transfers')
      await corePage.createButton.click()
      await page.getByLabel(deInventory.stockTransfers.create.fromSite).click()
      await page.getByRole('option', { name: /Vienna/ }).click()
      await page.getByLabel(deInventory.stockTransfers.create.toSite).click()
      await page.getByRole('option', { name: /Graz/ }).click()
      await page.getByLabel(deInventory.stockTransfers.create.addParts).fill('FILTER')
      await page.getByRole('option', { name: 'FILTER-01' }).click()
      await page.getByLabel(deInventory.stockTransfers.create.note).fill('Für Auftrag')
      await page.getByRole('button', { name: deInventory.actions.submitRequest }).click()

      await page.getByRole('button', { name: edit }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.locator('#transfer-from-site')).toHaveText(/Vienna/)
      await expect(dialog.locator('#transfer-to-site')).toHaveText(/Graz/)
      await expect(dialog.getByText('FILTER-01')).toBeVisible()
      await expect(dialog.getByLabel(deInventory.stockTransfers.create.note)).toHaveValue('Für Auftrag')
      await dialog.getByTestId('transfer-create-refused').scrollIntoViewIfNeeded()
      await expect(dialog.getByTestId('transfer-create-refused')).toBeInViewport()
      await testInfo.attach(`stock-transfer-create-edit-again-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(posts).toHaveLength(1)
    })

    test('Artikel: WHEN the create is refused THEN Erneut bearbeiten reopens the dialog with all entries and posts once', async ({ page }, testInfo) => {
      await mockCommon(page)
      const copy = deInventory.addItemDialog
      const posts: string[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
        route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 0 } })),
      )
      await page.route(/\/api\/margin-rules\/retail-suggestion/, (route) => route.fulfill(json({ retail_price: null, rule_name: null })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
        route.fulfill(json({ data: [], meta: { limit: 50, hasNextPage: false, nextCursor: null } })),
      )
      await page.route(/\/api\/inventory\/sku-lookup\//, (route) => route.fulfill(json({ exists: false, itemId: null })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))
      await mockCursorList(page, { path: '/api/inventory', rows: [createMockInventoryItem({ sku: 'MOCK-SKU-001' })] })
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        posts.push(route.request().url())
        return route.fulfill(json({}, 500))
      })
      await page.goto('/inventory')
      await page.locator('[data-table-row="true"]').first().waitFor()
      await page.getByRole('button', { name: copy.trigger }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel(copy.sku).fill('UIA-INV-0001')
      await dialog.getByLabel(copy.name).fill('Bremsscheibe vorne')
      await dialog.getByLabel(copy.costPrice).fill('42')
      await dialog.getByLabel(copy.retailPrice).fill('89')
      await dialog.getByRole('button', { name: copy.submit }).click()

      await page.getByRole('button', { name: copy.editAgain }).click()
      const reopened = page.getByRole('dialog')
      await expect(reopened.getByLabel(copy.sku)).toHaveValue('UIA-INV-0001')
      await expect(reopened.getByLabel(copy.name)).toHaveValue('Bremsscheibe vorne')
      await expect(reopened.getByLabel(copy.costPrice)).toHaveValue('42')
      await expect(reopened.getByLabel(copy.retailPrice)).toHaveValue('89')
      await testInfo.attach(`inventory-create-edit-again-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(posts).toHaveLength(1)
    })
  })
}
