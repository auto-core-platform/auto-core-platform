import { expect, test, type Page, type Request } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { InvoicePaymentPOM } from './pom/InvoicePaymentPOM'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { mockCursorList, mockScopeContextHandshake } from './utils/cursor-list-mock'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2848: an invoice of another allowed site shows its site and offers the switch instead of a dead-end payment form. */
const INVOICE_ID = 'inv-graz-1'
const SITES = [
  { id: 'e2e-site-id', code: 'W', name: 'Wien', legalEntityId: 'le-1' },
  { id: 'site-graz', code: 'G', name: 'Graz', legalEntityId: 'le-1' },
]

const grazInvoice = {
  id: INVOICE_ID,
  status: 'ISSUED',
  invoice_number: 'RE-2026-0063',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '1305.60',
  total_tax: '261.12',
  total_gross: '1566.72',
  tax_mode: 'STANDARD',
  workshop_order_id: 'wo-graz-1',
  workshop_order: { order_number: 'WO-2026-0031' },
  site_id: 'site-graz',
  site: { name: 'Graz' },
  customer_id: 'cust-1',
  customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com' },
  items: [],
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

async function openGrazInvoice(page: Page, sites = SITES) {
  const siteBoundReads: string[] = []
  page.on('request', (request: Request) => {
    const url = request.url()
    if (url.includes(`/api/invoices/${INVOICE_ID}/settlement`) || url.includes('/api/workshop/orders/wo-graz-1')) {
      siteBoundReads.push(`${request.method()} ${url}`)
    }
  })
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', sites)
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, grazInvoice)
  await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
    originalInvoiceId: INVOICE_ID,
    coverageStatus: 'NONE',
    creditedGross: '0.00',
    remainingGross: '1566.72',
    creditNotes: [],
    remainingLines: [],
  })
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0063' })).toBeVisible()
  return siteBoundReads
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test(`WHEN an accountant at Wien opens an invoice of Graz at ${viewport.width}px THEN the page names Graz, offers the switch, hides the payment form and makes no site-bound reads`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    const siteBoundReads = await openGrazInvoice(page)

    await expect(page.getByTestId('invoice-site-badge')).toHaveText('Graz')
    await expect(page.getByTestId('invoice-other-site-notice')).toContainText('Gehört zu Graz')
    const invoicePage = new RecordPagePOM(page)
    const change = await invoicePage.step('invoice.switchSite')
    await expect(change).toHaveText('Zu Graz wechseln')
    await expect(invoicePage.mainAction).toHaveAttribute('data-action-id', 'invoice.switchSite')
    await invoicePage.expectNotOffered('invoice.recordTransfer')
    await expect(new InvoicePaymentPOM(page).card).toHaveCount(0)
    if (viewport.width === 375) await invoicePage.showAllFacts()
    await expect(page.getByRole('link', { name: 'WO-2026-0031' })).toBeVisible()
    await expectNoPageScroll(page)
    expect(siteBoundReads).toEqual([])
    if (viewport.width === 375) {
      const box = (await change.boundingBox())!
      expect(box.height).toBeGreaterThanOrEqual(44)
    }
    await testInfo.attach(`invoice-other-site-notice-de-${viewport.width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}

test('WHEN the accountant has no access to the invoice site THEN the notice says so and offers no switch', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openGrazInvoice(page, [SITES[0]])
  await expect(page.getByTestId('invoice-other-site-notice')).toContainText('Kein Zugriff auf den Standort')
  await new RecordPagePOM(page).expectNotOffered('invoice.switchSite')
  await testInfo.attach('invoice-other-site-no-access-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

test('WHEN the switch is chosen THEN Graz is active and the transfer is recorded without a 404', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const siteBoundReads = await openGrazInvoice(page)
  expect(siteBoundReads).toEqual([])

  // After the switch the session reports Graz as the active site and the site-bound endpoints answer.
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/active-site'), async (route) => {
    await page.evaluate(() => window.localStorage.setItem('e2e-active-site-id', 'site-graz'))
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ activeSiteId: 'site-graz' }) })
  })
  let recorded = false
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/settlement`), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        invoiceId: INVOICE_ID,
        invoiceStatus: 'ISSUED',
        rksvMode: 'OFF',
        outstanding: recorded ? '0.00' : '1566.72',
        payment: null,
        bankPayments: recorded
          ? [{ id: 'mt1', method: 'BANK_TRANSFER', status: 'SETTLED', amount: '1566.72', currency: 'EUR', bookingDate: '2026-12-14', reference: 'Überweisung 12/2026', manual: true, reversalReason: null }]
          : [],
      }),
    }),
  )
  await mockJson(page, '/api/workshop/orders/wo-graz-1', createMockWorkshopOrder({ id: 'wo-graz-1', order_number: 'WO-2026-0031' }))
  const transfer = page.waitForResponse(
    (response) => response.url().includes(`/api/invoices/${INVOICE_ID}/transfer-payments`) && response.request().method() === 'POST',
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/transfer-payments`), (route) => {
    recorded = true
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ invoiceId: INVOICE_ID, invoiceStatus: 'ISSUED', outstanding: '0.00', payment: null, bankPayments: [] }) })
  })

  await new RecordPagePOM(page).run('invoice.switchSite')
  await expect(page.getByTestId('invoice-other-site-notice')).toHaveCount(0)
  const payment = new InvoicePaymentPOM(page)
  await payment.step('invoice.recordTransfer').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Betrag (EUR)').fill('1566,72')
  await dialog.getByLabel('Referenz', { exact: true }).fill('Überweisung 12/2026')
  await dialog.getByRole('button', { name: 'Erfassen' }).click()

  expect((await transfer).status()).toBe(201)
  await expect(payment.rows).toContainText('Überweisung (manuell)')
  await testInfo.attach('invoice-other-site-transfer-recorded-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

test('WHEN a tenant with two sites opens the invoice list THEN the Standort column shows the site of each invoice', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await mockJson(page, '/api/me/sites', SITES)
  await mockJson(page, '/api/saved-views', [])
  await mockCursorList(page, {
    path: '/api/sales/invoices',
    rows: [grazInvoice, { ...grazInvoice, id: 'inv-wien-1', invoice_number: 'RE-2026-0064', site_id: 'e2e-site-id', site: { name: 'Wien' } }],
    unpaged: 'array',
  })
  await page.goto('/sales/invoices')
  await expect(page.getByRole('columnheader', { name: /Standort/ })).toBeVisible()
  const graz = page.locator('[data-table-row]', { hasText: 'RE-2026-0063' })
  await expect(graz).toContainText('Graz')
  await expect(page.locator('[data-table-row]', { hasText: 'RE-2026-0064' })).toContainText('Wien')
  await testInfo.attach('invoice-list-site-column-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})
