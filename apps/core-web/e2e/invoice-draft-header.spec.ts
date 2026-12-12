import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }

/** AUT-1610: the draft header shows the draft number and links to the originating sales order. */
const INVOICE_ID = 'inv-draft-1610'

const draft = {
  id: INVOICE_ID,
  status: 'DRAFT',
  invoice_number: null,
  draft_number: 'RE-D-14',
  sales_order_id: 'so-1610',
  customer_id: 'cust-1610',
  customer: { id: 'cust-1610', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com', block_level: 'NONE' },
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  items: [{ id: 'line-1', description: 'Bremsbeläge', quantity: '1', unit_price: '100', tax_rate: '20', line_total: '100' }],
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

for (const locale of ['de', 'en'] as const) {
  test(`WHEN a draft is opened (${locale}, 375px) THEN the header shows the draft number, the order link and the tab title`, async ({ page }, testInfo) => {
    const copy = locale === 'de' ? deSales : enSales
    const consoleErrors: string[] = []
    const httpErrors: string[] = []
    page.on('console', (message) => message.type() === 'error' && consoleErrors.push(message.text()))
    page.on('response', (response) => response.status() >= 400 && httpErrors.push(`${response.status()} ${response.url()}`))
    await page.setViewportSize({ width: 375, height: 812 })
    await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, locale])
    await mockScopeContextHandshake(page)
    await mockJson(page, '/api/me/sites', [])
    await mockJson(page, '/api/saved-views', { data: [] })
    await mockJson(page, '/api/inventory', { data: [], total: 0 })
    await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, draft)
    await mockJson(page, '/api/sales-orders/so-1610', { id: 'so-1610', order_number: 'SO-2026-3', status: 'CONFIRMED', items: [] })

    await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)

    await expect(page.getByRole('heading', { name: copy.invoices.draft.title.replace('{{number}}', 'RE-D-14') })).toBeVisible()
    const link = page.getByRole('link', { name: copy.invoices.draft.fromOrder.replace('{{orderNumber}}', 'SO-2026-3') })
    await expect(link).toHaveAttribute('href', '/sales-orders/so-1610')
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await expect(page).toHaveTitle(/RE-D-14/)
    expect(consoleErrors).toEqual([])
    expect(httpErrors).toEqual([])
    await testInfo.attach(`invoice-draft-header-number-order-link-${locale}-375`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
