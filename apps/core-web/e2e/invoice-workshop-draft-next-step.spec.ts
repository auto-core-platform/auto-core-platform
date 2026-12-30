import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-1597: a workshop draft shows its source order and the next step instead of a dead end. */
const INVOICE_ID = 'inv-wd-1'
const ORDER_ID = 'wo-wd-1'

const draft = {
  id: INVOICE_ID,
  status: 'DRAFT',
  invoice_number: null,
  draft_number: 'RE-D-13',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '167.10',
  total_tax: '33.42',
  total_gross: '200.52',
  tax_mode: 'STANDARD',
  workshop_order_id: ORDER_ID,
  sales_order_id: null,
  customer: {
    id: 'cust-wd-1', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe',
    company_name: null, email: 'jane@example.com', phone: null,
  },
  items: [],
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

async function openDraft(page: Page) {
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, draft)
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}`, { id: ORDER_ID, order_number: 'WO-2026-0005', tasks: [] })
  await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
    invoiceId: INVOICE_ID, invoiceStatus: 'DRAFT', rksvMode: 'REQUIRED_EXTERNAL_KASSE', payment: null,
  })
  await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
    originalInvoiceId: INVOICE_ID, coverageStatus: 'NONE', creditedGross: '0.00', remainingGross: '200.52', creditNotes: [],
  })
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
}

function collectFlowErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`) })
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`) })
  return errors
}

for (const width of [375]) {
  test(`WHEN a workshop draft opens at ${width}px THEN the source order is shown and the next step opens it`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 812 })
    await openDraft(page)

    await new RecordPagePOM(page).showAllFacts()
    await expect(page.getByRole('link', { name: 'WO-2026-0005' })).toBeVisible()
    const next = await new RecordPagePOM(page).step('invoice.openWorkshopOrder')
    await expect(next).toHaveText(deSales.invoices.detail.issueInOrder)
    await expect(new RecordPagePOM(page).mainAction).toHaveAttribute('data-action-id', 'invoice.openWorkshopOrder')
    const box = (await next.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    if (width < 768) expect(box.height).toBeGreaterThanOrEqual(44)
    await expectNoPageScroll(page)
    expect(errors).toEqual([])

    await testInfo.attach(`aut-1597-workshop-draft-next-step-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await next.click()
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}\\?action=workOrder\\.issueInvoice$`))
  })
}

/** AUT-1596: heading, breadcrumb and tab title show the draft number, never an ID fragment. */
for (const width of [375, 1280]) {
  test(`WHEN a workshop draft opens at ${width}px THEN heading, tab title and the breadcrumb of the wide screen read the draft number`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 812 })
    await openDraft(page)

    const title = deSales.shared.invoiceDraftTitle.replace('{{number}}', 'RE-D-13')
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByText(title)).toBeVisible({ visible: width > 640 })
    await expect(page).toHaveTitle(new RegExp(title))
    await expect(page.getByText(/Rechnung inv-wd/)).toHaveCount(0)
    expect(errors).toEqual([])

    await testInfo.attach(`aut-1596-draft-title-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}
