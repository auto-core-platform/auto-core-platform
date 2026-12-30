import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { mockCursorList, mockScopeContextHandshake } from './utils/cursor-list-mock'
import { trackErrors, type ExpectedApiError } from './utils/track-errors'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

/** AUT-3324: ACCOUNTING downloads invoice PDFs from the detail page and the row menu. */
const INVOICE_ID = 'inv-pdf-3324'
const PDF_PATH = `/api/invoices/${INVOICE_ID}/pdf`
const download = deSales.invoices.detail.downloadPdf

const invoice = {
  id: INVOICE_ID,
  status: 'ISSUED',
  invoice_number: 'RE-2026-0121',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  workshop_order_id: null,
  customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
  items: [],
}

/** Serves the PDF route like the API: 404 until a POST generated it. Returns the methods called. */
async function mockInvoice(page: Page, { role = 'ACCOUNTING', stored = true, readStatus = 200 } = {}) {
  const calls: string[] = []
  let exists = stored
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  await mockScopeContextHandshake(page)
  const json = (path: string, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
    )
  await json('/api/me/sites', [])
  await json('/api/saved-views', [])
  await json(`/api/sales/invoices/${INVOICE_ID}`, invoice)
  await json(`/api/invoices/${INVOICE_ID}/settlement`, { invoiceId: INVOICE_ID, invoiceStatus: 'ISSUED', rksvMode: 'OFF', payment: null })
  await json(`/api/invoices/${INVOICE_ID}/credit-notes`, {
    originalInvoiceId: INVOICE_ID,
    coverageStatus: 'NONE',
    creditedGross: '0.00',
    remainingGross: '120.00',
    creditNotes: [],
  })
  await page.route(AutoCorePage.apiRouteMatcher(PDF_PATH), (route) => {
    const method = route.request().method()
    calls.push(method)
    if (method === 'POST') {
      exists = true
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ mode: 'generated' }) })
    }
    if (readStatus !== 200) {
      return route.fulfill({ status: readStatus, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
    }
    return exists
      ? route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4' })
      : route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Invoice PDF is not generated yet' }) })
  })
  return calls
}

async function expectDownload(page: Page, trigger: () => Promise<void>) {
  const started = page.waitForEvent('download')
  await trigger()
  expect((await started).suggestedFilename()).toBe('invoice_re_2026_0121.pdf')
  await expectToast(page.locator('[data-sonner-toast]').filter({ hasText: deSales.invoices.detail.pdfSuccess }))
}

/** Sonner fades a toast in; the screenshot is only readable once it is fully opaque. */
async function expectToast(toast: Locator) {
  await expect(toast).toHaveAttribute('data-mounted', 'true')
  await expect(toast).toHaveCSS('opacity', '1')
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function openDetail(page: Page, expected?: ExpectedApiError) {
  const errors = trackErrors(page, expected)
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: invoice.invoice_number })).toBeVisible()
  return errors
}

for (const width of [1280, 375]) {
  test(`WHEN ACCOUNTING downloads a stored PDF on the detail page at ${width}px THEN it is only read`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const calls = await mockInvoice(page)
    const errors = await openDetail(page)

    await expectDownload(page, () => new RecordPagePOM(page).run('invoice.downloadPdf'))

    expect(calls).toEqual(['GET'])
    expect(errors).toEqual([])
    await shot(page, testInfo, `invoice-pdf-accounting-detail-de-${width}`)
  })
}

test('WHEN ACCOUNTING downloads an invoice without a PDF THEN it is generated once and downloaded without a 403', async ({ page }, testInfo) => {
  const calls = await mockInvoice(page, { stored: false })
  const errors = await openDetail(page, { status: 404, urlSuffix: PDF_PATH })

  await expectDownload(page, () => new RecordPagePOM(page).run('invoice.downloadPdf'))

  expect(calls).toEqual(['GET', 'POST', 'GET'])
  expect(errors).toEqual([])
  await shot(page, testInfo, 'invoice-pdf-accounting-missing-generated-de-1280')
})

test('WHEN ACCOUNTING uses the row menu of the invoice list THEN the PDF downloads', async ({ page }, testInfo) => {
  const calls = await mockInvoice(page)
  await mockCursorList(page, { path: '/api/sales/invoices', rows: [invoice], unpaged: 'array' })
  const errors = trackErrors(page)
  await page.goto('/sales/invoices')
  await page.getByRole('cell', { name: invoice.invoice_number }).click({ button: 'right' })

  await expectDownload(page, () => page.getByRole('button', { name: download, exact: true }).click())

  expect(calls).toEqual(['GET'])
  expect(errors).toEqual([])
  await shot(page, testInfo, 'invoice-pdf-accounting-row-menu-de-1280')
})

test('WHEN reading the PDF fails THEN an error shows and nothing is generated', async ({ page }, testInfo) => {
  const calls = await mockInvoice(page, { readStatus: 500 })
  await openDetail(page)

  await new RecordPagePOM(page).run('invoice.downloadPdf')

  await expectToast(page.locator('[data-sonner-toast][data-type="error"]'))
  expect(calls).toEqual(['GET'])
  await shot(page, testInfo, 'invoice-pdf-accounting-read-error-de-1280')
})

test('WHEN a mechanic opens the invoice THEN there is no download and no PDF request', async ({ page }, testInfo) => {
  const calls = await mockInvoice(page, { role: 'TECH' })
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await page.waitForLoadState('networkidle')

  // The whole office is closed for a mechanic, so no invoice step can show.
  await expect(page.getByRole('heading', { name: 'Bürozugang eingeschränkt' })).toBeVisible()
  await expect(page.locator('[data-action-id="invoice.downloadPdf"]')).toHaveCount(0)
  expect(calls).toEqual([])
  await shot(page, testInfo, 'invoice-pdf-mechanic-no-download-de-1280')
})
