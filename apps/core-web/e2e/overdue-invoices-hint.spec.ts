import { expect, test, type Page, type TestInfo } from '@playwright/test'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import {
  createMockCustomer,
  createMockCustomerDetailResponse,
  createMockInventoryItem,
  createMockListResponse,
  createMockSalesOrder,
} from './utils/mock-factories'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'
import { mockPartPrices } from './utils/mock-part-prices'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

const CUSTOMER_ID = 'cust-overdue-1'
const ORDER_ID = 'so-overdue-1'
const FLAG_URL = `/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/overdue-flag`
const PHONE = { width: 375, height: 812 }
const DESKTOP = { width: 1280, height: 800 }

type Role = 'SALES' | 'ACCOUNTING'

async function setup(page: Page, options: { role?: Role; overdue?: boolean; lang?: 'de' | 'en'; asOf?: string } = {}) {
  const { role = 'SALES', overdue = true, lang = 'de', asOf = null } = options
  await page.addInitScript(
    ([r, l]) => {
      window.localStorage.setItem('e2e-active-role', r)
      window.localStorage.setItem('acp:ui-language', l)
    },
    [role, lang],
  )
  const customer = createMockCustomer({ id: CUSTOMER_ID, first_name: 'Ada', last_name: 'Lovelace' })
  const part = createMockInventoryItem({ id: 'part-overdue-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 })
  const order = {
    ...createMockSalesOrder({ id: ORDER_ID, order_number: 'SO-2026-0901', status: 'DRAFT', customer }),
    items: [{ id: 'line-1', description: 'Oil Filter', quantity: '1', unit_price: '10', tax_rate: '20', total: '10' }],
  }
  const calls = { flag: 0, posts: 0 }
  const empty = (path: string | RegExp) => page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))

  await ensureDefaultScopeContextHandshake(page)
  await mockNoLegacyDocuments(page)
  await mockPartPrices(page)
  await empty('/api/me/sites')
  await empty('/api/saved-views')
  // AUT-3359: order lines ask for the site stock; an empty answer leaves the figures of the part search.
  await empty('/api/inventory/stock-at-site')
  await empty(new RegExp(`/api/customers/${CUSTOMER_ID}/.+`))
  await empty(/\/api\/tyre-sets\/by-customer\/.*/)
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
    route.fulfill({ json: { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([customer]) }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
    route.fulfill({ json: createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Ada', last_name: 'Lovelace' }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([part]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: createMockListResponse([]) })
    calls.posts += 1
    return route.fulfill({ status: 201, json: order })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), (route) => route.fulfill({ json: order }))
  await page.route(AutoCorePage.apiRouteMatcher(FLAG_URL), (route) => {
    calls.flag += 1
    return route.fulfill({ json: { customer_id: CUSTOMER_ID, has_overdue: overdue, as_of: asOf } })
  })
  return calls
}

async function pickCustomer(page: Page, title: string) {
  await new AutoCorePage(page, title).navigate('/sales-orders/new')
  await page.getByRole('combobox').first().click()
  await page.getByRole('option', { name: /Ada Lovelace/i }).click()
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

const hint = (page: Page) => page.getByTestId('overdue-invoices-hint')

test.describe('Overdue invoices hint at the counter (AUT-2823)', () => {
  for (const { lang, viewport, sales, customers } of [
    { lang: 'de', viewport: PHONE, sales: deSales, customers: deCustomers },
    { lang: 'en', viewport: DESKTOP, sales: enSales, customers: enCustomers },
  ] as const) {
    test(`WHEN SALES picks a customer with an overdue invoice THEN one hint shows and the order is still saved (${lang})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const errors = trackErrors(page)
      const calls = await setup(page, { lang })
      await pickCustomer(page, sales.orders.create.title)

      await expect(hint(page)).toHaveCount(1)
      await expect(hint(page)).toHaveText(customers.detail.overdueInvoicesHint)
      await expect(hint(page)).not.toContainText(/\d/)
      await page.getByRole('button', { name: sales.orders.create.addLine }).click()
      await page.getByRole('option', { name: /OIL-1/ }).click()
      await expect.poll(() => calls.posts).toBe(1)
      await expect(page.getByRole('button', { name: sales.orders.create.done })).toBeEnabled()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      expect(errors).toEqual([])
      await shot(page, testInfo, `overdue-invoices-hint-order-create-${lang}-${viewport.width}`)
    })
  }

  test('WHEN SALES opens the order of such a customer THEN the hint shows under the customer', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    const errors = trackErrors(page)
    await setup(page)
    await page.goto(`/sales-orders/${ORDER_ID}`)

    await expect(hint(page)).toHaveText(deCustomers.detail.overdueInvoicesHint)
    await expect(hint(page)).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    expect(errors).toEqual([])
    await shot(page, testInfo, 'overdue-invoices-hint-order-detail-de-375')
  })

  for (const { lang, sales, customers } of [
    { lang: 'de', sales: deSales, customers: deCustomers },
    { lang: 'en', sales: enSales, customers: enCustomers },
  ] as const) {
    test(`WHEN legacy items are overdue THEN the counter hint names the snapshot date without amounts (${lang})`, async ({ page }, testInfo) => {
      await page.setViewportSize(PHONE)
      const errors = trackErrors(page)
      await setup(page, { lang, asOf: '2026-07-22' })
      await pickCustomer(page, sales.orders.create.title)

      await expect(hint(page)).toContainText(customers.detail.overdueInvoicesHint)
      await expect(hint(page)).toContainText(customers.detail.overdueInvoicesHintAsOf.replace('{{date}}', '22. Juli 2026'))
      await expect(hint(page)).not.toContainText(/€|EUR|\d,\d{2}/)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      expect(errors).toEqual([])
      await shot(page, testInfo, `overdue-invoices-hint-order-create-stand-${lang}-375`)
    })
  }

  test('WHEN nothing is overdue THEN the new order shows no hint', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    const errors = trackErrors(page)
    const calls = await setup(page, { overdue: false })
    await pickCustomer(page, deSales.orders.create.title)

    await expect.poll(() => calls.flag).toBeGreaterThan(0)
    await expect(hint(page)).toHaveCount(0)
    expect(errors).toEqual([])
    await shot(page, testInfo, 'overdue-invoices-hint-order-create-none-de-375')
  })

  test('WHEN accounting opens the customer THEN the amounts badge shows and no hint is requested', async ({ page }, testInfo) => {
    await page.setViewportSize(DESKTOP)
    const errors = trackErrors(page)
    const calls = await setup(page, { role: 'ACCOUNTING' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/summary'), (route) =>
      route.fulfill({ json: { totalOutstanding: '31396.92', totalOverdue: '23961.60', invoiceCount: 3 } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`), (route) =>
      route.fulfill({ json: { customer_id: CUSTOMER_ID, as_of: null, currency: 'EUR', count: 0, overdue_count: 0, net_open_amount: '0.00' } }),
    )
    await page.goto(`/customers/${CUSTOMER_ID}`)

    await expect(page.getByTestId('receivables-badge')).toContainText('23.961,60')
    await expect(hint(page)).toHaveCount(0)
    expect(calls.flag).toBe(0)
    expect(errors).toEqual([])
    await shot(page, testInfo, 'overdue-invoices-hint-accounting-customer-de-1280')
  })
})
