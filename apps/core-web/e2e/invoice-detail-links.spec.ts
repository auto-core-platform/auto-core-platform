import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-1598: customer, origin order and vehicle on the invoice detail are links. */
const INVOICE_ID = 'inv-links-1'

const invoice = {
  id: INVOICE_ID,
  status: 'ISSUED',
  invoice_number: 'RE-2026-0004',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  customer_id: 'cust-links-1',
  vehicle_id: 'veh-links-1',
  workshop_order_id: 'wo-links-1',
  customer: {
    id: 'cust-links-1',
    type: 'PRIVATE',
    first_name: 'Jane',
    last_name: 'Doe',
    company_name: null,
    email: 'jane@example.com',
    phone: '+43 660 1234567',
  },
  vehicle: { id: 'veh-links-1', make: 'VW', model: 'Golf', year: 2019, plate: 'W-12345A' },
  items: [],
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

async function openInvoice(page: Page) {
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, invoice)
  await mockJson(page, '/api/workshop/orders/wo-links-1', {
    id: 'wo-links-1',
    order_number: 'WO-2026-0006',
    status: 'COMPLETED',
    tasks: [],
  })
  await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
    invoiceId: INVOICE_ID,
    invoiceStatus: 'ISSUED',
    rksvMode: 'REQUIRED_EXTERNAL_KASSE',
    payment: null,
  })
  await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
    originalInvoiceId: INVOICE_ID,
    coverageStatus: 'NONE',
    creditedGross: '0.00',
    remainingGross: '120.00',
    creditNotes: [],
  })
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0004' })).toBeVisible()
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test(`WHEN invoice RE-2026-0004 opens at ${viewport.width}px THEN customer, WO-2026-0006 and vehicle are links`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    await openInvoice(page)

    const customer = page.getByRole('link', { name: 'Jane Doe · +43 660 1234567' })
    const order = page.getByRole('link', { name: 'WO-2026-0006' })
    const vehicle = page.getByRole('link', { name: 'W-12345A · VW Golf' })
    await expect(customer).toHaveAttribute('href', '/customers/cust-links-1')
    await expect(order).toHaveAttribute('href', '/workshop/orders/wo-links-1')
    await expect(vehicle).toHaveAttribute('href', '/vehicles/veh-links-1')
    await vehicle.scrollIntoViewIfNeeded()
    await expectNoPageScroll(page)
    if (viewport.width === 375) {
      for (const link of [customer, order, vehicle]) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    await testInfo.attach(`invoice-detail-links-de-${viewport.width}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
}

test('WHEN the order link is clicked THEN the workshop order detail route opens', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openInvoice(page)
  await page.getByRole('link', { name: 'WO-2026-0006' }).click()
  await expect(page).toHaveURL(/\/workshop\/orders\/wo-links-1$/)
  await testInfo.attach('invoice-detail-order-link-opened-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})
