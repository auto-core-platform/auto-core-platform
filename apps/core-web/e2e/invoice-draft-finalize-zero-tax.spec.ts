import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

/** AUT-2376: a 0 % line is sent back unchanged on finalize; a missing accounting mapping names the line. */
const INVOICE_ID = 'inv-draft-2376'

const draft = {
  id: INVOICE_ID,
  status: 'DRAFT',
  sales_order_id: 'so-2376',
  customer_id: 'cust-2376',
  customer: {
    id: 'cust-2376',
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
  total_net: '100.00',
  total_tax: '0.00',
  total_gross: '100.00',
  items: [
    { id: 'line-1', description: 'Export part', quantity: '1', unit_price: '100', tax_rate: '0', line_total: '100' },
  ],
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openFinalizeDialog(page: Page, patches: Array<{ items?: Array<{ taxRate?: number }> }>) {
  await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, 'de'])
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await mockJson(page, '/api/inventory', { data: [], total: 0 })
  await mockJson(page, '/api/sales-orders/so-2376', { id: 'so-2376', status: 'CONFIRMED', items: [] })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => {
    if (route.request().method() === 'PATCH') {
      patches.push(route.request().postDataJSON() as { items?: Array<{ taxRate?: number }> })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draft) })
  })
}

async function confirmFinalize(page: Page) {
  await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
  await page.getByRole('button', { name: deSales.invoices.draft.finalize }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: deSales.invoiceEditor.finalizeDialog.confirm }).click()
}

test('WHEN a 0 % draft is finalized without an accounting mapping THEN the saved rate stays 0 and the message names line 1', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
  const unexpected: string[] = []
  const patches: Array<{ items?: Array<{ taxRate?: number }> }> = []
  page.on('pageerror', (error) => unexpected.push(error.message))
  page.on('console', (message) => {
    // The browser logs the expected 422 of the finalize call itself.
    if (message.type() === 'error' && !message.text().includes('422')) unexpected.push(message.text())
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && !response.url().endsWith(`/${INVOICE_ID}/finalize`)) {
      unexpected.push(`${response.status()} ${response.url()}`)
    }
  })
  await page.setViewportSize({ width: 375, height: 812 })
  await openFinalizeDialog(page, patches)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}/finalize`), (route) =>
    route.fulfill({
      status: 422,
      contentType: 'application/json',
      body: JSON.stringify({
        statusCode: 422,
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        message: 'Accounting mapping is incomplete for one or more invoice lines.',
        params: { lineNumber: '1', taxRate: '0.00' },
      }),
    }),
  )

  await confirmFinalize(page)

  const message = deSales.finalize.mappingIncompleteLine.replace('{{line}}', '1').replace('{{taxRate}}', '0.00')
  await expect(page.getByRole('alertdialog').getByText(message)).toBeVisible()
  expect(patches.at(-1)?.items?.[0]?.taxRate).toBe(0)
  expect(unexpected).toEqual([])
  await testInfo.attach('invoice-finalize-zero-tax-mapping-line-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

for (const width of [1280, 375]) {
  test(`AUT-3468 ${width}px: finalizing a taken number names it and links to the number series`, async ({ page }, testInfo) => {
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await page.setViewportSize({ width, height: 812 })
    await openFinalizeDialog(page, [])
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}/finalize`), (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 409,
          code: 'INVOICE_NUMBER_ALREADY_USED',
          message: 'Invoice number RE-2026-0001 is already used. Free from 79.',
          takenNumber: 'RE-2026-0001',
          nextFreeNumber: '79',
          legalEntityId: 'le-1',
        }),
      }),
    )
    await confirmFinalize(page)

    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByRole('alert')).toHaveText('RE-2026-0001 ist schon vergeben. Frei ab 79.')
    const link = dialog.getByRole('link', { name: deCommon.invoiceNumber.openSettings })
    await expect(link).toHaveAttribute('href', '/settings/finance?legalEntityId=le-1')
    expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    expect(pageErrors).toEqual([])
    await testInfo.attach(`invoice-finalize-number-taken-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}
