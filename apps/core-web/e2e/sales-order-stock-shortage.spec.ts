import { expect, test, type Page } from './fixtures/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockInventoryItem, createMockListResponse, createMockSalesOrder } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { heightOf } from './utils/height-of'
import { openOrderMenu } from './utils/sales-order-more-menu'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }
import { mockPartPrices } from './utils/mock-part-prices'

test.beforeEach(({ page }) => mockPartPrices(page))

/** AUT-3359: a missing part shows on the line and on the order before the invoice is issued, and is named on refusal. */
const PHONE = { width: 375, height: 812 }
const ORDER_ID = 'so-stock-3359'
const INVOICE_ID = 'inv-stock-3359'

const line = (id: string, partId: string, sku: string, description: string, quantity: number) => ({
  id,
  catalog_item_id: partId,
  catalog_item: { sku },
  description,
  quantity: String(quantity),
  unit_price: '10',
  total: String(quantity * 10),
  tax_rate: '20',
  picked_quantity: '0',
})

const filter = (id: string, quantity: number) => line(id, 'part-filter', 'OF-1025-VAL', 'Oil filter', quantity)
const pads = (id: string, quantity: number) => line(id, 'part-pads', 'BP-1008-MAN', 'Brake pads', quantity)

async function mockJson(page: Page, path: string, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

/** Stock at the site: 22 filters, no pads. Records every request. */
async function mockStock(page: Page, requests: URL[] = []) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    const ids = (url.searchParams.get('itemIds') ?? '').split(',')
    return route.fulfill({
      json: ids.map((id) => ({ catalog_item_id: id, quantity_available: id === 'part-filter' ? 22 : 0 })),
    })
  })
}

async function mockBase(page: Page, language: 'de' | 'en' = 'de') {
  await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, language])
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await mockJson(page, '/api/inventory', createMockListResponse([]))
  // AUT-3376: the detail page offers the customer's vehicles.
  const { customer } = createMockSalesOrder()
  await mockJson(page, `/api/customers/${customer.id}`, customer)
}

async function mockOrder(page: Page, items: ReturnType<typeof line>[], overrides: Record<string, unknown> = {}) {
  await mockJson(page, `/api/sales-orders/${ORDER_ID}`, {
    ...createMockSalesOrder({ id: ORDER_ID, status: 'CONFIRMED' }),
    site_id: 'site-of-order',
    items,
    ...overrides,
  })
}

async function attach(page: Page, testInfo: import('@playwright/test').TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

for (const [language, sales, common, partLine] of [
  ['de', deSales, deCommon, 'OF-1025-VAL · Oil filter: 100 benötigt, 22 verfügbar'],
  ['en', enSales, enCommon, 'OF-1025-VAL · Oil filter: 100 needed, 22 available'],
] as const) {
  test(`WHEN two lines of one part need more than the site holds THEN the ${language} detail page marks both and names the part`, async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    const problems = trackErrors(page)
    const requests: URL[] = []
    await mockBase(page, language)
    await mockStock(page, requests)
    await mockOrder(page, [filter('a', 60), filter('b', 40), pads('c', 1)])

    await page.goto(`/sales-orders/${ORDER_ID}`)
    // 78 are missing for both lines together, never more than a line needs.
    const { missing_one: one, missing_other: other } = sales.orders.detail.lineState
    for (const [id, text] of [['a', other.replace('{{quantity}}', '60')], ['b', other.replace('{{quantity}}', '40')], ['c', one.replace('{{quantity}}', '1')]]) {
      await expect(page.getByTestId(`sales-order-line-state-${id}`)).toHaveText(text)
    }
    // One line of notices; the second part stands behind "+1".
    const missing = page.getByTestId('sales-order-shortage')
    await expect(missing).toHaveCount(1)
    await expect(missing).toContainText(sales.orders.detail.shortage.title)
    await expect(missing).toContainText(partLine)
    await page.getByRole('button', { name: common.documentNotices.more_one.replace('{{count}}', '1') }).click()
    await expect(missing).toHaveCount(2)
    await expect(missing.last()).toContainText('BP-1008-MAN')
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    // One request for all lines, bound to the order's site; no request per line.
    expect(requests.map((url) => url.searchParams.get('siteId'))).toEqual(['site-of-order'])
    expect(requests[0].searchParams.get('itemIds')).toBe('part-filter,part-pads')
    expect(problems).toEqual([])
    await attach(page, testInfo, `sales-order-stock-short-detail-${language}-375`)
  })
}

test('WHEN one part is missing THEN the phone view offers to invoice the rest and asks for a partial invoice', async ({ page }, testInfo) => {
  await page.setViewportSize(PHONE)
  const problems = trackErrors(page)
  await mockBase(page)
  await mockStock(page)
  await mockOrder(page, [filter('a', 2), pads('b', 1)])
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}/create-partial-invoice`), (route) =>
    route.fulfill({ status: 201, json: { id: INVOICE_ID, status: 'DRAFT', sales_order_id: ORDER_ID, items: [] } }),
  )
  await mockJson(page, '/api/sales/invoices', createMockListResponse([]))
  await mockJson(page, '/api/sales/invoices/billable-orders', createMockListResponse([]))
  await mockJson(page, '/api/sales/invoices/capped-count', { count: 0, isCapped: false })

  await page.goto(`/sales-orders/${ORDER_ID}`)
  // The bar has room for one button on a phone: this one stands in "⋯".
  const partial = (await openOrderMenu(page)).getByRole('menuitem', { name: deSales.orders.detail.partial.action })
  await expect.poll(heightOf(partial)).toBeGreaterThanOrEqual(44)
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  await attach(page, testInfo, 'sales-order-partial-delivery-action-de-375')

  await partial.click()
  const posted = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/create-partial-invoice'))
  await page.getByRole('alertdialog').getByRole('button', { name: deSales.orders.detail.createInvoice }).click()
  await posted
  expect(problems).toEqual([])
})

test('WHEN the order has an invoice draft THEN the read-only lines still show the shortage', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await mockBase(page)
  await mockStock(page)
  await mockOrder(page, [filter('a', 100)], { invoice: { id: INVOICE_ID, invoice_number: null, status: 'DRAFT' } })

  await page.goto(`/sales-orders/${ORDER_ID}`)
  await expect(page.getByTestId('sales-order-locked-notice')).toBeVisible()
  await expect(page.getByTestId('sales-order-line-state-a')).toHaveText('78 fehlen')
  await expect(page.getByTestId('sales-order-shortage')).toBeVisible()
  expect(problems).toEqual([])
  await attach(page, testInfo, 'sales-order-stock-short-locked-de')
})

test('WHEN the stock covers every line THEN the lines stay grey and no shortage is shown', async ({ page }, testInfo) => {
  await page.setViewportSize(PHONE)
  const problems = trackErrors(page)
  await mockBase(page)
  await mockStock(page)
  await mockOrder(page, [filter('a', 22)])

  await page.goto(`/sales-orders/${ORDER_ID}`)
  await expect(page.getByTestId('sales-order-line-state-a')).toHaveText(deSales.orders.detail.lineState.waiting)
  await expect(page.getByTestId('sales-order-line-state-a')).toHaveClass(/text-muted-foreground/)
  await expect(page.getByTestId('sales-order-shortage')).toHaveCount(0)
  expect(problems).toEqual([])
  await attach(page, testInfo, 'sales-order-stock-covered-detail-de-375')
})

test('WHEN the stock request fails THEN the order stays usable and claims no stock figure', async ({ page }, testInfo) => {
  await page.setViewportSize(PHONE)
  await mockBase(page)
  await mockJson(page, '/api/inventory/stock-at-site', { statusCode: 500, message: 'boom' }, 500)
  await mockOrder(page, [filter('a', 100)])

  const failed = page.waitForResponse((res) => res.url().includes('stock-at-site'))
  await page.goto(`/sales-orders/${ORDER_ID}`)
  await failed
  await expect(page.locator('#line-0-description')).toHaveValue('Oil filter')
  await expect(page.locator('[data-stock-state]')).toHaveCount(0)
  await expect(page.getByTestId('sales-order-shortage')).toHaveCount(0)
  await attach(page, testInfo, 'sales-order-stock-request-failed-de-375')
})

test('WHEN a new order line asks for more than is available THEN the line turns red with the missing quantity', async ({ page }, testInfo) => {
  await page.setViewportSize(PHONE)
  const problems = trackErrors(page)
  await mockBase(page)
  await mockStock(page)
  await mockJson(
    page,
    '/api/inventory',
    createMockListResponse([
      createMockInventoryItem({ id: 'part-filter', sku: 'OF-1025-VAL', name: 'Oil filter', quantity_available: 22 }),
      createMockInventoryItem({ id: 'part-pads', sku: 'BP-1008-MAN', name: 'Brake pads', quantity_available: 0 }),
    ]),
  )

  await page.goto('/sales-orders/new')
  for (const sku of ['OF-1025-VAL', 'BP-1008-MAN']) {
    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: new RegExp(sku) }).click()
  }
  await expect(page.locator('[data-stock-state="short"]')).toHaveText('0 verfügbar, 1 fehlt')
  await page.locator('#line-0-quantity').fill('100')
  const firstLine = page.locator('[data-stock-state="short"]').first()
  await expect(firstLine).toHaveText('22 verfügbar, 78 fehlen')
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  expect(problems).toEqual([])
  // Mid-screen, so no sticky bar covers it: the trial click fails if something lies on top of the text.
  await firstLine.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await firstLine.click({ trial: true })
  await testInfo.attach('sales-order-stock-short-create-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

for (const [language, sales, message] of [
  ['de', deSales, 'OF-1025-VAL: 100 benötigt, 22 verfügbar.'],
  ['en', enSales, 'OF-1025-VAL: 100 needed, 22 available.'],
] as const) {
  test(`WHEN issuing is refused for stock THEN the ${language} message names part, need and availability`, async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    const problems = trackErrors(page, { status: 409, urlSuffix: `/${INVOICE_ID}/finalize` })
    await mockBase(page, language)
    await mockStock(page)
    await mockOrder(page, [filter('a', 100)])
    await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, {
      id: INVOICE_ID,
      status: 'DRAFT',
      sales_order_id: ORDER_ID,
      customer_id: 'cust-3359',
      customer: { id: 'cust-3359', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', block_level: 'NONE' },
      date: new Date().toISOString(),
      due_date: new Date().toISOString(),
      total_net: '1000',
      total_tax: '200',
      total_gross: '1200',
      items: [{ id: 'il-1', description: 'Oil filter', quantity: '100', unit_price: '10', tax_rate: '20', line_total: '1000' }],
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.request().method() === 'GET' ? route.fallback() : route.fulfill({ json: { id: INVOICE_ID, status: 'DRAFT' } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}/finalize`), (route) =>
      route.fulfill({
        status: 409,
        json: {
          statusCode: 409,
          code: 'SALES_STOCK_INSUFFICIENT',
          message: 'Insufficient ATP',
          itemNo: 'OF-1025-VAL',
          requested: '100',
          available: '22',
        },
      }),
    )

    await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
    await page.getByRole('button', { name: sales.invoices.draft.finalize }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: sales.invoiceEditor.finalizeDialog.confirm }).click()

    await expect(page.getByRole('alertdialog').getByText(message)).toBeVisible()
    expect(problems).toEqual([])
    await attach(page, testInfo, `invoice-finalize-stock-short-${language}-375`)
  })
}
