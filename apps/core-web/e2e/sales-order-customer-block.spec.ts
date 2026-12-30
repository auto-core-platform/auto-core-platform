import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockInventoryItem, createMockListResponse, createMockSalesOrder } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }
import { mockPartPrices } from './utils/mock-part-prices'
import { RecordPagePOM } from './pom/RecordPagePOM'

test.beforeEach(({ page }) => mockPartPrices(page))

const PHONE = { width: 375, height: 812 }
const ORDER_ID = 'so-block-1'
const REASON = 'Zahlungsverzug'

type Level = 'NONE' | 'INVOICING' | 'ALL'

async function setup(page: Page, level: Level, options: { role?: 'OWNER' | 'ADMIN'; createStatus?: 201 | 400 } = {}) {
  const { role = 'ADMIN', createStatus = 201 } = options
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  const customer = createMockCustomer({
    id: 'cust-block-1',
    first_name: 'Ada',
    last_name: 'Lovelace',
    block_level: level,
    block_reason: level === 'NONE' ? null : REASON,
  })
  const part = createMockInventoryItem({ id: 'part-block-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 })
  const order = {
    ...createMockSalesOrder({ id: ORDER_ID, order_number: 'SO-2026-0900', status: 'DRAFT', customer }),
    // Decimals are strings, as the API serialises them.
    items: [{ id: 'line-1', description: 'Oil Filter', quantity: '1', unit_price: '10', tax_rate: '20', total: '10' }],
  }
  const posts: Array<Record<string, unknown>> = []

  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([customer]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-block-1'), (route) => route.fulfill({ json: customer }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([part]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: createMockListResponse([]) })
    posts.push(route.request().postDataJSON())
    if (createStatus === 400) {
      return route.fulfill({ status: 400, json: { statusCode: 400, code: 'CUSTOMER_BLOCKED_ORDERS' } })
    }
    await route.fulfill({ status: 201, json: order })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), (route) => route.fulfill({ json: order }))
  return { posts }
}

async function pickCustomer(page: Page, title: string = deSales.orders.create.title) {
  await new AutoCorePage(page, title).navigate('/sales-orders/new')
  await page.getByRole('combobox').first().click()
  await page.getByRole('option', { name: /Ada Lovelace/i }).click()
}

async function addPart(page: Page, addLine: string = deSales.orders.create.addLine) {
  await page.getByRole('button', { name: addLine }).click()
  await page.getByRole('option', { name: /OIL-1/ }).click()
}

async function shot(page: Page, testInfo: { attach: (name: string, options: { body: Buffer; contentType: string }) => Promise<void> }, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

const done = (page: Page) => page.getByRole('button', { name: deSales.orders.create.done })
/** Longer than the autosave debounce: a save that were due would have been sent by now. */
const AUTOSAVE_SETTLED_MS = 2000

// AUT-3359: order lines ask for the site stock; an empty answer leaves the figures of the part search.
test.beforeEach(async ({ page }) => {
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) => route.fulfill({ json: [] }))
})

/** The line under the main button of an order. */
const reason = (page: Page) => page.getByTestId('document-totals').getByTestId('disabled-reason')

test.describe('Sales order for a blocked customer (AUT-3361)', () => {
  test.use({ viewport: PHONE })

  test('WHEN a fully blocked customer is picked THEN block and reason show and no order is saved', async ({ page }, testInfo) => {
    await page.clock.install()
    const errors = trackErrors(page)
    const server = await setup(page, 'ALL')
    await pickCustomer(page)
    await addPart(page)

    await expect(page.getByText(REASON)).toBeVisible()
    await expect(page.getByText(deCustomers.block.overrideOwnerOnly)).toBeVisible()
    await expect(done(page)).toBeDisabled()
    await expect(page.getByTestId('disabled-reason')).toHaveText(deSales.orders.block.noNewOrder)
    await page.clock.runFor(AUTOSAVE_SETTLED_MS)
    expect(server.posts).toHaveLength(0)
    expect(errors).toEqual([])
    await shot(page, testInfo, 'sales-order-block-all-create-de-375')
  })

  test('WHEN an owner overrides a full block with a reason THEN "Fertig" creates the order with it', async ({ page }, testInfo) => {
    await page.clock.install()
    const errors = trackErrors(page)
    const server = await setup(page, 'ALL', { role: 'OWNER' })
    await pickCustomer(page)
    await addPart(page)
    await expect(done(page)).toBeDisabled()

    await page.getByLabel(deCustomers.block.overrideCheckbox).check()
    await page.getByLabel(deCustomers.block.overrideReasonLabel).fill('Kulanz')
    await page.clock.runFor(AUTOSAVE_SETTLED_MS)
    expect(server.posts).toHaveLength(0)
    await expect(done(page)).toBeEnabled()
    await shot(page, testInfo, 'sales-order-block-all-owner-override-de-375')
    await done(page).click()

    await expect(page).toHaveURL(new RegExp(`/sales-orders/${ORDER_ID}$`))
    expect(server.posts).toHaveLength(1)
    expect(server.posts[0]).toMatchObject({ overrideCustomerBlock: true, blockOverrideReason: 'Kulanz' })
    await expect(page.getByTestId('sales-order-customer-block')).toContainText(REASON)
    expect(errors).toEqual([])
    await shot(page, testInfo, 'sales-order-block-all-detail-de-375')
  })

  test('WHEN an invoicing-blocked customer is picked THEN the page warns and the order is still saved', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const server = await setup(page, 'INVOICING')
    await pickCustomer(page)

    const notice = page.getByTestId('sales-order-customer-block')
    await expect(notice).toContainText(REASON)
    await expect(notice).toContainText(deSales.orders.block.invoiceRefused)
    await addPart(page)
    await expect.poll(() => server.posts.length).toBe(1)
    expect(server.posts[0]).not.toHaveProperty('overrideCustomerBlock')
    await expect(done(page)).toBeEnabled()
    expect(errors).toEqual([])
    await shot(page, testInfo, 'sales-order-block-invoicing-create-de-375')
  })

  test('WHEN the order of an invoicing-blocked customer is opened THEN the block is explained before "Rechnung erstellen"', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page, 'INVOICING')
    await page.goto(`/sales-orders/${ORDER_ID}`)

    await expect(page.getByTestId('sales-order-customer-block')).toContainText(REASON)
    await expect(reason(page)).toHaveText(deSales.orders.detail.createInvoiceBlocked)
    await expect(await new RecordPagePOM(page).step('salesOrder.createInvoice')).toHaveAccessibleDescription(
      deSales.orders.detail.createInvoiceBlocked,
    )
    expect(errors).toEqual([])
    await shot(page, testInfo, 'sales-order-block-invoicing-detail-de-375')
  })

  test('WHEN the customer is not blocked THEN no block notice shows', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const server = await setup(page, 'NONE')
    await pickCustomer(page)
    await addPart(page)
    await expect.poll(() => server.posts.length).toBe(1)
    await expect(page.getByTestId('sales-order-customer-block')).toHaveCount(0)
    await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
    await shot(page, testInfo, 'sales-order-block-none-create-de-375')

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await expect(await new RecordPagePOM(page).step('salesOrder.createInvoice')).toBeEnabled()
    await expect(page.getByTestId('sales-order-customer-block')).toHaveCount(0)
    await expect(reason(page)).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('WHEN the server refuses a block the page did not know THEN the translated reason shows', async ({ page }, testInfo) => {
    const errors = trackErrors(page, { status: 400, urlSuffix: '/api/sales-orders' })
    await setup(page, 'NONE', { createStatus: 400 })
    await pickCustomer(page)
    await addPart(page)

    const refusal = page.getByText(deErrors.codes.CUSTOMER_BLOCKED_ORDERS)
    await expect(refusal).toBeVisible()
    // The toast slides in from below the bottom navigation.
    await expect(refusal).toBeInViewport({ ratio: 1 })
    expect(errors).toEqual([])
    await testInfo.attach('sales-order-block-server-refusal-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the app runs in English THEN the full block is explained in English', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await setup(page, 'ALL')
    await pickCustomer(page, enSales.orders.create.title)
    await addPart(page, enSales.orders.create.addLine)

    await expect(page.getByTestId('disabled-reason')).toHaveText(enSales.orders.block.noNewOrder)
    await shot(page, testInfo, 'sales-order-block-all-create-en-375')
  })
})
