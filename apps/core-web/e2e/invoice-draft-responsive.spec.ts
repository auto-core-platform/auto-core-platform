import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }

/** AUT-1606: the invoice draft editor fits tablet and phone widths without horizontal scroll. */
const INVOICE_ID = 'inv-draft-1606'

const draft = {
  id: INVOICE_ID,
  status: 'DRAFT',
  sales_order_id: 'so-1606',
  customer_id: 'cust-1606',
  customer: { id: 'cust-1606', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com', block_level: 'NONE' },
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  items: [
    { id: 'line-1', description: 'Bremsbeläge vorne', quantity: '2', unit_price: '50.5', tax_rate: '20', line_total: '101' },
    { id: 'line-2', description: 'Arbeitszeit', quantity: '1', unit_price: '80', tax_rate: '20', line_total: '80' },
  ],
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openDraft(page: Page, locale: 'de' | 'en', items = draft.items) {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('console', (message) => message.type() === 'error' && problems.push(`console: ${message.text()}`))
  page.on('requestfailed', (request) => problems.push(`failed: ${request.url()}`))
  page.on('response', (response) => response.status() >= 400 && problems.push(`${response.status()}: ${response.url()}`))
  await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, locale])
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await mockJson(page, '/api/inventory', { data: [], total: 0 })
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, { ...draft, items })
  await mockJson(page, '/api/sales-orders/so-1606', { id: 'so-1606', status: 'CONFIRMED', items: [] })
  await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
  const copy = locale === 'de' ? deSales : enSales
  await expect(page.getByRole('heading', { name: copy.invoices.draft.title })).toBeVisible()
  return { copy, problems }
}

test.describe('Invoice draft layout (AUT-1606)', () => {
  for (const [locale, width, height] of [['de', 768, 1024], ['de', 390, 844], ['en', 375, 812]] as const) {
    test(`WHEN the draft opens at ${width}px (${locale}) THEN nothing overflows, every field is at least 64x44 and finalize is reachable`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      const { copy, problems } = await openDraft(page, locale)
      const lines = copy.invoiceEditor.lineItemsTable

      await expect(page.getByRole('row')).toHaveCount(2)
      for (const index of [0, 1]) {
        for (const suffix of ['description', 'quantity', 'price', 'tax']) {
          const field = page.locator(`#line-${index}-${suffix}`)
          await expect(field).toBeVisible()
          const box = (await field.boundingBox())!
          expect(box.width, `${suffix} ${index} width`).toBeGreaterThanOrEqual(64)
          expect(box.height, `${suffix} ${index} height`).toBeGreaterThanOrEqual(44)
        }
      }
      await expect(page.getByLabel(lines.price, { exact: true }).first()).toHaveValue('50.5')
      await expect(page.getByLabel(lines.tax, { exact: true }).first()).toHaveValue('20')
      await expect(page.getByText('€121.20')).toBeVisible()
      const finalize = page.getByRole('button', { name: copy.invoices.draft.finalize })
      await expect(finalize).toBeVisible()
      const finalizeBox = (await finalize.boundingBox())!
      expect(finalizeBox.x + finalizeBox.width).toBeLessThanOrEqual(width)
      if (width < 600) expect(finalizeBox.height).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      expect(problems).toEqual([])
      await testInfo.attach(`invoice-draft-lines-${locale}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }

  test('WHEN the draft opens on desktop THEN the lines stay a table with column headers', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const { copy, problems } = await openDraft(page, 'de')
    const lines = copy.invoiceEditor.lineItemsTable

    for (const name of [lines.description, lines.qty, lines.price, lines.tax, lines.total]) {
      await expect(page.getByRole('columnheader', { name, exact: true })).toBeVisible()
    }
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('invoice-draft-lines-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the draft has no lines at 390px THEN only the add button shows and nothing overflows', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const { copy, problems } = await openDraft(page, 'de', [])

    await expect(page.getByRole('button', { name: copy.invoiceEditor.lineItemsTable.addLine })).toBeVisible()
    await expect(page.locator('#line-0-description')).toHaveCount(0)
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('invoice-draft-no-lines-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a line is invalid at 390px THEN its error shows inside the card without overflow', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const { copy, problems } = await openDraft(page, 'de')

    await page.locator('#line-0-quantity').fill('-2')
    await expect(page.getByText(copy.invoiceEditor.lineItemsTable.errors.quantity)).toBeVisible()
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('invoice-draft-line-error-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
