import { type Page } from '@playwright/test'
import { test, expect } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockSalesOrder } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { pageOverflow } from './utils/phone-layout'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import { openOrderMenu } from './utils/sales-order-more-menu'

const ORDER_ID = 'so-quote'
const NUMBER = 'SO-2026-70'
const DAY = 24 * 60 * 60 * 1000

async function setSession(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('acp:ui-language', 'de')
    window.localStorage.setItem('e2e-active-role', 'SALES')
  })
}

const quoteOrder = () => {
  const order = createMockSalesOrder({ id: ORDER_ID, order_number: NUMBER, status: 'DRAFT', total_amount: '180.00' })
  return {
    ...order,
    status: 'QUOTE',
    quote_valid_until: new Date(Date.now() + 14 * DAY).toISOString(),
    customer: { ...order.customer, email: 'kunde@example.com' },
    notes: null,
    items: [
      { id: 'line-1', description: 'Bremsscheibe', quantity: '4', unit_price: '50.00', total: '180.00', tax_rate: '20', picked_quantity: '0', line_discount_type: 'PERCENTAGE', line_discount_value: '10' },
    ],
  }
}

/** Serves one quote that becomes a draft order on POST /quote/convert. */
async function mockQuote(page: Page) {
  let order: Record<string, unknown> = quoteOrder()
  const calls: string[] = []
  // The invoice page the hand-off opens lists the invoices behind the draft.
  await mockCursorList(page, { path: '/api/sales/invoices', rows: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/billable-orders'), (r) =>
    r.fulfill({ json: { sales_orders: [], workshop_orders: [], sales_total: 0, workshop_total: 0 } }),
  )
  const route = (path: string) => AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}${path}`)
  await page.route(route(''), (r) => r.fulfill({ json: order }))
  // The converted order offers to change its customer and car, which reads the customer.
  const { customer } = quoteOrder()
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (r) =>
    r.fulfill({ json: { ...customer, vehicles: [] } }),
  )
  await page.route(route('/quote/pdf'), (r) => {
    calls.push('pdf')
    return r.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7 quote' })
  })
  await page.route(route('/quote/convert'), (r) => {
    calls.push('convert')
    order = { ...order, status: 'DRAFT', quote_valid_until: null }
    return r.fulfill({ json: order })
  })
  await page.route(route('/create-invoice'), (r) => {
    calls.push('create-invoice')
    return r.fulfill({ status: 201, json: { id: 'inv-quote', status: 'DRAFT', invoice_number: null } })
  })
  return calls
}

test('WHEN a quote is printed and converted THEN the order can be invoiced', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setSession(page)
  const calls = await mockQuote(page)
  await page.goto(`/sales-orders/${ORDER_ID}`)
  const action = (id: string) => page.locator(`[data-action-id="${id}"]`)

  await expect(action('salesQuote.convert')).toBeVisible()
  await expect(action('salesOrder.createInvoice')).toHaveCount(0)
  const expectTouchSize = (id: string) =>
    expect.poll(async () => Math.round((await action(id).boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  for (const id of ['salesQuote.pdf', 'salesQuote.convert']) await expectTouchSize(id)
  await openOrderMenu(page)
  for (const id of ['salesQuote.send', 'salesQuote.reject']) await expectTouchSize(id)
  await testInfo.attach('sales-quote-more-menu-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  await page.keyboard.press('Escape')
  expect(await pageOverflow(page)).toBe(0)

  const download = page.waitForEvent('download')
  await action('salesQuote.pdf').click()
  expect((await download).suggestedFilename()).toBe(`${NUMBER}.pdf`)
  await testInfo.attach('sales-quote-detail-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  await action('salesQuote.convert').click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText(deSales.orders.quote.convertConfirm)
  await confirm.getByRole('button', { name: deSales.orders.quote.convert }).click()

  await expect(action('salesQuote.convert')).toHaveCount(0)
  await action('salesOrder.createInvoice').click()
  await page.getByRole('alertdialog').getByRole('button', { name: deSales.orders.detail.createInvoice }).click()
  await expect.poll(() => calls).toEqual(['pdf', 'convert', 'create-invoice'])
  await expect(page).not.toHaveURL(new RegExp(`/sales-orders/${ORDER_ID}$`))
  await testInfo.attach('sales-quote-invoiced-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
