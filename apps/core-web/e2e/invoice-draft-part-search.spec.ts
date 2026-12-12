import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

/** AUT-1612: the part search shows a formatted net price, flags stock 0 and resets an invalid quantity. */
const INVOICE_ID = 'inv-draft-1612'

const draft = {
  id: INVOICE_ID,
  status: 'DRAFT',
  sales_order_id: 'so-1612',
  customer_id: 'cust-1612',
  customer: { id: 'cust-1612', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com', block_level: 'NONE' },
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '0.00',
  total_tax: '0.00',
  total_gross: '0.00',
  items: [{ id: 'line-1', description: 'Altes Teil', quantity: '-2', unit_price: '10', tax_rate: '20', line_total: '-20' }],
}

const parts = [
  { id: 'p1', name: 'Ölfilter Volvo', sku: 'OF-1001-VOL', price: 61, quantity_available: 1 },
  { id: 'p2', name: 'Ölfilter Porsche', sku: 'OF-1019-POR', price: 79, quantity_available: 0 },
]

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openPartSearch(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  page.on('response', (response) => response.status() >= 400 && errors.push(`${response.status()} ${response.url()}`))
  await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, 'de'])
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await mockJson(page, '/api/inventory', { data: parts, meta: { total: 2, page: 1, limit: 10, pageCount: 1 } })
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, draft)
  await mockJson(page, '/api/sales-orders/so-1612', { id: 'so-1612', status: 'CONFIRMED', items: [] })
  await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
  await page.getByRole('button', { name: deSales.invoiceEditor.lineItemsTable.searchPartAria.replace('{{index}}', '1') }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  return errors
}

test.describe('Invoice draft part search (AUT-1612)', () => {
  test('WHEN the part search opens at 375px THEN prices read "€ 79,00 netto" and stock 0 is flagged', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = await openPartSearch(page)
    const dialog = page.getByRole('dialog')

    await expect(dialog.getByText(/OF-1019-POR · Bestand: 0 · .*79,00.* netto/)).toBeVisible()
    await expect(dialog.getByText(/OF-1001-VOL · Bestand: 1 · .*61,00.* netto/)).toBeVisible()
    await expect(dialog.getByText(deSales.invoiceEditor.partSearch.outOfStock)).toHaveCount(1)
    expect(errors).toEqual([])
    await testInfo.attach('part-search-net-price-stock-zero-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a part is picked on a line with quantity -2 THEN the quantity is 1', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = await openPartSearch(page)

    await page.getByRole('dialog').getByText('Ölfilter Porsche').click()

    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByLabel(deSales.invoiceEditor.lineItemsTable.qty, { exact: true })).toHaveValue('1')
    expect(errors).toEqual([])
    await testInfo.attach('part-search-quantity-reset-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
