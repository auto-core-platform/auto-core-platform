import { expect, test, type Page } from './fixtures/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { heightOf } from './utils/height-of'
import { AutoCorePage } from './pom/AutoCorePage'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

/** AUT-3330: the tax case of a draft and the list for the Zusammenfassende Meldung, on a phone. */
const INVOICE_ID = 'inv-draft-3330'
const TEXT = deSales.taxCase

const draft = {
  id: INVOICE_ID,
  status: 'DRAFT',
  sales_order_id: 'so-3330',
  customer_id: 'cust-3330',
  customer: {
    id: 'cust-3330',
    type: 'COMPANY',
    company_name: 'Muster GmbH',
    first_name: 'Erika',
    last_name: 'Muster',
    email: 'erika@example.com',
    vat_id: 'DE123456789',
    block_level: 'NONE',
  },
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  supply_date_from: null,
  supply_date_to: null,
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  items: [
    { id: 'line-1', description: 'Bremsbelag', quantity: '1', unit_price: '100', tax_rate: '20', line_total: '100' },
  ],
}

const view = {
  taxCase: 'DOMESTIC',
  suggestion: 'IC_SUPPLY',
  options: [
    { taxCase: 'DOMESTIC', missing: [] },
    { taxCase: 'IC_SUPPLY', missing: [] },
    { taxCase: 'REVERSE_CHARGE', missing: [] },
    { taxCase: 'EXPORT', missing: ['customer_country_not_third'] },
    { taxCase: 'THIRD_COUNTRY_SERVICE', missing: ['customer_country_not_third'] },
  ],
  sellerVatId: 'ATU12345678',
  customerVatId: 'DE123456789',
  viesResult: null,
  viesCheckedOn: null,
  viesMissingConfirmed: false,
  proofPresent: false,
}

async function openGerman(page: Page) {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.addInitScript(([key]) => localStorage.setItem(key, 'de'), [UI_LANGUAGE_STORAGE_KEY])
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ json: body })
  })
}

test('WHEN the EU supply is picked on a phone draft THEN VAT is zero and the VIES warning shows', async ({ page }, testInfo) => {
  await openGerman(page)
  await mockJson(page, '/api/inventory', { data: [], total: 0 })
  await mockJson(page, '/api/sales-orders/so-3330', { id: 'so-3330', status: 'CONFIRMED', items: [] })
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, draft)
  let stored = view
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/tax-case`), (route) => {
    if (route.request().method() === 'PUT') stored = { ...stored, ...route.request().postDataJSON() }
    return route.fulfill({ json: stored })
  })

  await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
  const card = page.getByTestId('tax-case-card')
  const select = card.getByRole('combobox', { name: TEXT.title })
  await expect.poll(heightOf(select)).toBeGreaterThanOrEqual(44)
  await select.selectOption('IC_SUPPLY')

  await expect(card.getByRole('status')).toHaveText(TEXT.viesWarning)
  await expect(card.getByText(TEXT.proofTask)).toBeVisible()
  // A phone shows only gross in the bar: without VAT it is the net amount.
  const gross = page.getByTestId('document-total-gross')
  await expect(gross).toBeVisible()
  await expect(gross).toContainText(/€\s100,00/)
  await expect(page.getByTestId('document-total-tax')).toContainText(/€\s0,00/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  // Tall enough that the bottom navigation does not cover the lower part of the card.
  await page.setViewportSize({ width: 375, height: 1400 })
  await testInfo.attach('invoice-tax-case-eu-supply-de-375', {
    body: await card.screenshot(),
    contentType: 'image/png',
  })
})

test('WHEN the recapitulative statement is opened on a phone THEN the rows download as a file', async ({ page }, testInfo) => {
  await openGerman(page)
  await mockJson(page, '/api/finance/recapitulative-statement', {
    rows: [
      { sellerVatId: 'ATU12345678', customerVatId: 'DE123456789', customerName: 'Muster GmbH', kind: 'SUPPLY', netAmount: '1234.50' },
      { sellerVatId: 'ATU12345678', customerVatId: 'FR12345678901', customerName: 'Garage Dupont', kind: 'SERVICE', netAmount: '480.00' },
    ],
  })

  await page.goto('/finance/recapitulative-statement')
  await expect(page.getByTestId('recapitulative-rows').getByRole('listitem')).toHaveCount(2)
  const link = page.getByRole('button', { name: deFinance.recapitulativeStatement.export })
  await expect.poll(heightOf(link)).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await testInfo.attach('recapitulative-statement-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })

  const download = page.waitForEvent('download')
  await link.click()
  expect((await download).suggestedFilename()).toMatch(/^zm-\d{4}-\d{2}-\d{4}-\d{2}\.csv$/)
})
