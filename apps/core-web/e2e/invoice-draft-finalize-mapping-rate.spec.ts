import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }

/** AUT-2886: a free 10 % line without a mapping for that rate names line and rate and points to the settings. */
const INVOICE_ID = 'inv-draft-2886'

const draft = {
  id: INVOICE_ID,
  status: 'DRAFT',
  sales_order_id: 'so-2886',
  customer_id: 'cust-2886',
  customer: {
    id: 'cust-2886',
    type: 'PRIVATE',
    first_name: 'Jane',
    last_name: 'Doe',
    email: 'jane@example.com',
    block_level: 'NONE',
  },
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  supply_date_from: null,
  supply_date_to: null,
  total_net: '50.00',
  total_tax: '5.00',
  total_gross: '55.00',
  items: [
    { id: 'line-1', description: 'Betriebsanleitung', quantity: '1', unit_price: '50', tax_rate: '10', line_total: '50' },
  ],
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

for (const [language, sales] of [
  ['de', deSales],
  ['en', enSales],
] as const) {
  test(`WHEN a free 10 % line has no accounting mapping THEN the ${language} message names line 1, rate 10 and the accounting settings`, async ({ page }, testInfo) => {
    const problems = trackErrors(page, { status: 422, urlSuffix: `/${INVOICE_ID}/finalize` })
    await page.setViewportSize({ width: 375, height: 812 })
    await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, language])
    await mockScopeContextHandshake(page)
    await mockJson(page, '/api/me/sites', [])
    await mockJson(page, '/api/saved-views', { data: [] })
    await mockJson(page, '/api/inventory', { data: [], total: 0 })
    await mockJson(page, '/api/sales-orders/so-2886', { id: 'so-2886', status: 'CONFIRMED', items: [] })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draft) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}/finalize`), (route) =>
      route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 422,
          code: 'ACCOUNTING_MAPPING_INCOMPLETE',
          message: 'Accounting mapping is incomplete for one or more invoice lines.',
          params: { lineNumber: '1', taxRate: '10.00' },
        }),
      }),
    )

    await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
    await new RecordPagePOM(page).run('invoice.finalize')
    await page.getByRole('alertdialog').getByRole('button', { name: sales.invoiceEditor.finalizeDialog.confirm }).click()

    const message = sales.finalize.mappingIncompleteLine.replace('{{line}}', '1').replace('{{taxRate}}', language === 'en' ? '10%' : '10 %')
    await expect(page.getByRole('alertdialog').getByText(message)).toBeVisible()
    expect(problems).toEqual([])
    await testInfo.attach(`invoice-finalize-mapping-rate-10-${language}-375`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}
