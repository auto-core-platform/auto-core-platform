import { expect, test, type Page, type Request } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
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
    await expect(page.getByRole('button', { name: 'Zu Graz wechseln' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Überweisung erfassen' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'WO-2026-0031' })).toBeVisible()
    await expectNoPageScroll(page)
    expect(siteBoundReads).toEqual([])
    if (viewport.width === 375) {
      const box = (await page.getByRole('button', { name: 'Zu Graz wechseln' }).boundingBox())!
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
  await expect(page.getByRole('button', { name: /wechseln/ })).toHaveCount(0)
  await testInfo.attach('invoice-other-site-no-access-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

test('WHEN the switch is chosen THEN the active site is set to Graz', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openGrazInvoice(page)
  const switchRequest = page.waitForRequest(
    (request) => request.url().includes('/api/me/active-site') && request.method() === 'PATCH',
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/active-site'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ activeSiteId: 'site-graz' }) }),
  )
  await page.getByRole('button', { name: 'Zu Graz wechseln' }).click()
  expect((await switchRequest).postDataJSON()).toEqual({ siteId: 'site-graz' })
  await testInfo.attach('invoice-other-site-switch-requested-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})
